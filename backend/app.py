# app.py
# This is the MAIN Flask server — the "brain" of the application.
# It receives requests from the frontend, coordinates scraping, saves to DB, and returns results.

import os
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from dotenv import load_dotenv

# Import our custom modules
from apify_service import scrape_linkedin_profiles, validate_linkedin_urls
from database import save_profiles, get_all_profiles, clear_all_profiles

# ─────────────────────────────────────────────
# APP INITIALIZATION
# ─────────────────────────────────────────────

# Load all variables from .env file into the environment
load_dotenv()

# Create the Flask application instance
# __name__ tells Flask where to look for templates and static files
app = Flask(__name__, static_folder="../frontend", static_url_path="")

# Enable CORS (Cross-Origin Resource Sharing)
# This allows the frontend (running in browser) to call our backend API
# Without this, browsers block requests between different origins
CORS(app)


# ─────────────────────────────────────────────
# ROUTE 1: Serve the Frontend HTML Page
# ─────────────────────────────────────────────
@app.route("/")
def serve_frontend():
    """
    When someone visits http://127.0.0.1:5000 in their browser,
    Flask serves the index.html file from the /frontend folder.
    """
    return send_from_directory("../frontend", "index.html")


# ─────────────────────────────────────────────
# ROUTE 2: Health Check
# ─────────────────────────────────────────────
@app.route("/api/health", methods=["GET"])
def health_check():
    """
    Simple endpoint to verify the server is running.
    Visit: http://127.0.0.1:5000/api/health
    """
    return jsonify({
        "status": "ok",
        "message": "LinkedIn Mass Scraper API is running! 🚀"
    }), 200


# ─────────────────────────────────────────────
# ROUTE 3: Scrape LinkedIn Profiles (MAIN ENDPOINT)
# ─────────────────────────────────────────────
@app.route("/api/scrape", methods=["POST"])
def scrape_profiles():
    """
    This is the core API endpoint.
    
    The frontend sends a POST request with a JSON body like:
    {
        "urls": "https://linkedin.com/in/person1\nhttps://linkedin.com/in/person2"
    }
    
    This function:
    1. Validates the URLs
    2. Sends them to Apify for scraping
    3. Saves results to MongoDB Atlas
    4. Returns the scraped profiles to the frontend
    """
    try:
        # ── Parse the incoming JSON request ──
        data = request.get_json()

        if not data or "urls" not in data:
            return jsonify({
                "error": "No URLs provided. Send JSON with a 'urls' field."
            }), 400

        raw_urls = data["urls"]

        # ── Validate and clean the URLs ──
        valid_urls = validate_linkedin_urls(raw_urls)

        if not valid_urls:
            return jsonify({
                "error": "No valid LinkedIn URLs found. Make sure URLs contain 'linkedin.com/in/'"
            }), 400


        if len(valid_urls) != 1:
            return jsonify({
                "error": f"Exactly one LinkedIn URL is allowed per run. Received {len(valid_urls)}."
            }), 400
        print(f"\n📋 Received {len(valid_urls)} valid LinkedIn URLs:")
        for url in valid_urls:
            print(f"   → {url}")

        # ── Send to Apify for scraping ──
        print("\n🔄 Sending to Apify...")
        scraped_data = scrape_linkedin_profiles(valid_urls)

        if not scraped_data:
            return jsonify({
                "error": "Apify returned no results. Check your API token and URLs.",
                "urls_sent": valid_urls
            }), 500

        # ── Save results to MongoDB ──
        print("\n💾 Saving to MongoDB...")
        db_summary = save_profiles(scraped_data)

        # ── Return success response to frontend ──
        return jsonify({
            "success": True,
            "message": f"Successfully scraped {len(scraped_data)} profiles!",
            "profiles": scraped_data,
            "database_summary": db_summary
        }), 200

    except ValueError as e:
        # Configuration errors (missing API keys, etc.)
        return jsonify({"error": str(e)}), 400

    except TimeoutError as e:
        # Apify took too long
        return jsonify({"error": str(e)}), 504

    except Exception as e:
        # Catch-all for unexpected errors
        print(f"💥 Unexpected error in /api/scrape: {e}")
        return jsonify({"error": f"Internal server error: {str(e)}"}), 500


# ─────────────────────────────────────────────
# ROUTE 4: Get All Saved Profiles from DB
# ─────────────────────────────────────────────
@app.route("/api/profiles", methods=["GET"])
def get_profiles():
    """
    Returns ALL profiles stored in MongoDB.
    The frontend calls this on page load to show previously scraped profiles.
    
    Visit: http://127.0.0.1:5000/api/profiles
    """
    try:
        profiles = get_all_profiles()
        return jsonify({
            "success": True,
            "count": len(profiles),
            "profiles": profiles
        }), 200

    except Exception as e:
        return jsonify({"error": f"Failed to fetch profiles: {str(e)}"}), 500


# ─────────────────────────────────────────────
# ROUTE 5: Clear All Profiles (for testing)
# ─────────────────────────────────────────────
@app.route("/api/profiles/clear", methods=["DELETE"])
def clear_profiles():
    """
    Deletes ALL profiles from MongoDB.
    Useful for testing and resetting.
    
    Call: DELETE http://127.0.0.1:5000/api/profiles/clear
    """
    try:
        deleted_count = clear_all_profiles()
        return jsonify({
            "success": True,
            "message": f"Deleted {deleted_count} profiles from the database."
        }), 200

    except Exception as e:
        return jsonify({"error": f"Failed to clear profiles: {str(e)}"}), 500


# ─────────────────────────────────────────────
# START THE SERVER
# ─────────────────────────────────────────────
if __name__ == "__main__":
    print("=" * 60)
    print("  LinkedIn Mass Scraper — Flask Backend")
    print("=" * 60)
    print("  Server starting at: http://127.0.0.1:5000")
    print("  Health check:       http://127.0.0.1:5000/api/health")
    print("  All profiles:       http://127.0.0.1:5000/api/profiles")
    print("=" * 60)

    # debug=True → auto-reloads server when you change code (great for development)
    # host='0.0.0.0' → accessible from any device on your network
    # port=5000 → the port number
    app.run(debug=True, host="0.0.0.0", port=5000)
