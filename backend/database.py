# database.py
# This file handles ALL MongoDB Atlas connection and data operations.
# Think of it as the "librarian" — it knows how to store and find data.

import os
from pymongo import MongoClient
from pymongo.errors import ConnectionFailure, ServerSelectionTimeoutError
from dotenv import load_dotenv
from datetime import datetime

# Load environment variables from .env file
load_dotenv()

# ─────────────────────────────────────────────
# STEP 1: Connect to MongoDB Atlas
# ─────────────────────────────────────────────
def get_db_connection():
    """
    Creates and returns a MongoDB database connection.
    Uses the MONGO_URI from your .env file.
    """
    try:
        mongo_uri = os.getenv("MONGO_URI")

        if not mongo_uri:
            raise ValueError("MONGO_URI is not set in your .env file!")

        # MongoClient() creates a connection pool to your Atlas cluster
        # serverSelectionTimeoutMS=5000 means: if it can't connect in 5 seconds, fail fast
        client = MongoClient(mongo_uri, serverSelectionTimeoutMS=5000)

        # This forces an actual connection attempt (ping the server)
        client.admin.command('ping')
        print("✅ Connected to MongoDB Atlas successfully!")

        # Access the 'linkedinDB' database (created automatically if it doesn't exist)
        db = client["linkedinDB"]
        return db

    except ServerSelectionTimeoutError:
        print("❌ ERROR: Could not connect to MongoDB. Check your MONGO_URI and IP whitelist.")
        raise
    except ConnectionFailure as e:
        print(f"❌ MongoDB Connection Failed: {e}")
        raise
    except Exception as e:
        print(f"❌ Unexpected error: {e}")
        raise


# ─────────────────────────────────────────────
# STEP 2: Save scraped profiles to MongoDB
# ─────────────────────────────────────────────
def save_profiles(profiles: list) -> dict:
    """
    Takes a list of scraped LinkedIn profiles and saves them to MongoDB.
    
    Each profile gets:
    - All original scraped data
    - A 'scraped_at' timestamp
    - Duplicate checking by LinkedIn URL
    
    Returns a summary of how many were saved vs skipped.
    """
    db = get_db_connection()

    # 'profiles' is the MongoDB collection (like a SQL table)
    collection = db["profiles"]

    # Create a unique index on 'linkedInUrl' to prevent duplicate entries
    # If this index already exists, MongoDB simply ignores this command
    collection.create_index("linkedInUrl", unique=True, sparse=True)

    saved = 0      # Count of newly saved profiles
    skipped = 0    # Count of profiles already in the database
    errors = 0     # Count of profiles that failed to save

    for profile in profiles:
        try:
            # Add a timestamp so you know WHEN this was scraped
            profile["scraped_at"] = datetime.utcnow().isoformat()

            # upsert=True means:
            #   - If a profile with this URL already exists → UPDATE it
            #   - If it doesn't exist → INSERT it
            basic_info = profile.get("basic_info", {}) if isinstance(profile.get("basic_info"), dict) else {}
            linkedin_url = (
                profile.get("linkedInUrl")
                or profile.get("linkedinUrl")
                or profile.get("url")
                or profile.get("profileUrl")
                or basic_info.get("profile_url")
            )
            if not linkedin_url:
                print("⚠️ Skipping profile without LinkedIn URL.")
                errors += 1
                continue
            profile["linkedInUrl"] = linkedin_url
            
            result = collection.update_one(
                {"linkedInUrl": linkedin_url},   # Find by LinkedIn URL
                {"$set": profile},               # Set all fields to new values
                upsert=True                      # Insert if not found
            )

            if result.upserted_id:
                saved += 1      # A new document was inserted
            else:
                skipped += 1    # An existing document was updated

        except Exception as e:
            print(f"⚠️ Error saving profile: {e}")
            errors += 1

    summary = {
        "saved": saved,
        "updated": skipped,
        "errors": errors,
        "total": len(profiles)
    }
    print(f"📦 DB Summary: {summary}")
    return summary


# ─────────────────────────────────────────────
# STEP 3: Retrieve all saved profiles
# ─────────────────────────────────────────────
def get_all_profiles() -> list:
    """
    Fetches ALL profiles from the MongoDB 'profiles' collection.
    Returns them as a list of dictionaries.
    """
    db = get_db_connection()
    collection = db["profiles"]

    # Find all documents, sorted newest first
    # We exclude MongoDB's internal '_id' field because it's not JSON-serializable by default
    profiles = list(
        collection.find({}, {"_id": 0}).sort("scraped_at", -1)
    )

    print(f"📋 Retrieved {len(profiles)} profiles from MongoDB.")
    return profiles


# ─────────────────────────────────────────────
# STEP 4: Delete all profiles (for testing)
# ─────────────────────────────────────────────
def clear_all_profiles() -> int:
    """
    Deletes ALL profiles from the collection.
    Useful for testing and resetting data.
    Returns the count of deleted documents.
    """
    db = get_db_connection()
    collection = db["profiles"]
    result = collection.delete_many({})
    print(f"🗑️ Deleted {result.deleted_count} profiles.")
    return result.deleted_count
