import os, re, requests, time
from dotenv import load_dotenv
load_dotenv()

APIFY_ACTOR_ID = "apimaestro~linkedin-profile-batch-scraper-no-cookies-required"
APIFY_BASE_URL = "https://api.apify.com/v2"

def scrape_linkedin_profiles(profile_urls):
    apify_token = os.getenv("APIFY_TOKEN")
    if not apify_token:
        raise ValueError("APIFY_TOKEN is missing from .env file!")
    if not profile_urls:
        raise ValueError("No LinkedIn URLs provided!")
    usernames = []
    for url in profile_urls:
        username = _extract_username(url)
        if username:
            usernames.append(username)
            print("   Extracted username: " + username)
        else:
            print("   Skipping: " + url)
    if not usernames:
        raise ValueError("Could not extract any usernames.")
    print("Sending " + str(len(usernames)) + " username(s) to Apify...")
    payload = {"usernames": usernames}
    run_url = APIFY_BASE_URL + "/acts/" + APIFY_ACTOR_ID + "/runs"
    params  = {"token": apify_token}
    headers = {"Content-Type": "application/json"}
    response = requests.post(run_url, json=payload, headers=headers, params=params, timeout=30)
    if response.status_code not in [200, 201]:
        raise Exception("Failed to start actor. Status: " + str(response.status_code) + " Response: " + response.text)
    run_id = response.json()["data"]["id"]
    print("Actor started! Run ID: " + run_id)
    return _wait_for_run(run_id, apify_token)

def _extract_username(url):
    url = url.strip().rstrip("/")
    match = re.search(r"linkedin\.com/in/([^/?#\s]+)", url)
    if match:
        return match.group(1)
    if "/" not in url and "." not in url:
        return url
    return None

def _wait_for_run(run_id, apify_token, max_wait=300):
    status_url = APIFY_BASE_URL + "/actor-runs/" + run_id
    params = {"token": apify_token}
    elapsed = 0
    print("Waiting for results (max " + str(max_wait) + "s)...")
    while elapsed < max_wait:
        time.sleep(5)
        elapsed += 5
        r = requests.get(status_url, params=params, timeout=15)
        status = r.json()["data"]["status"]
        print("   [" + str(elapsed) + "s] Status: " + status)
        if status == "SUCCEEDED":
            print("Run completed!")
            return _fetch_results(run_id, apify_token)
        if status in ["FAILED", "ABORTED", "TIMED-OUT"]:
            raise Exception("Apify run " + status + ". Check https://console.apify.com")
    raise TimeoutError("Timed out after " + str(max_wait) + "s.")

def _fetch_results(run_id, apify_token):
    url = APIFY_BASE_URL + "/actor-runs/" + run_id + "/dataset/items"
    params = {"token": apify_token, "format": "json", "clean": "true"}
    r = requests.get(url, params=params, timeout=30)
    if r.status_code != 200:
        raise Exception("Could not fetch results. Status: " + str(r.status_code))
    raw_results = r.json()
    normalized = _normalize_profiles(raw_results)
    print("Got " + str(len(normalized)) + " profile(s).")
    return normalized


def _normalize_profiles(results):
    """Normalize actor output into the flat shape used by frontend/database."""
    normalized = []
    for item in results or []:
        if not isinstance(item, dict):
            continue

        basic = item.get("basic_info") if isinstance(item.get("basic_info"), dict) else {}
        location_obj = basic.get("location") if isinstance(basic.get("location"), dict) else {}
        skills = _extract_skills(item, basic)

        profile_url = (
            basic.get("profile_url")
            or item.get("linkedInUrl")
            or item.get("linkedinUrl")
            or item.get("url")
            or item.get("profileUrl")
        )
        if isinstance(profile_url, str) and not profile_url.startswith("http"):
            profile_url = "https://www.linkedin.com/in/" + profile_url.strip().strip("/")

        normalized.append({
            "fullName": (
                item.get("fullName")
                or item.get("fullname")
                or basic.get("fullname")
                or item.get("name")
            ),
            "firstName": item.get("firstName") or basic.get("first_name"),
            "lastName": item.get("lastName") or basic.get("last_name"),
            "headline": item.get("headline") or basic.get("headline") or item.get("title"),
            "about": item.get("about") or basic.get("about"),
            "email": _extract_email(item, basic),
            "location": (
                item.get("location")
                or location_obj.get("full")
                or location_obj.get("city")
                or item.get("city")
            ),
            "locationCity": location_obj.get("city"),
            "locationCountry": location_obj.get("country"),
            "currentJobCompanyName": (
                item.get("currentJobCompanyName")
                or basic.get("current_company")
                or item.get("company")
            ),
            "followerCount": item.get("followerCount") or basic.get("follower_count"),
            "connectionCount": item.get("connectionCount") or basic.get("connection_count"),
            "skills": skills,
            "linkedInUrl": profile_url,
            "profileImageUrl": (
                item.get("profileImageUrl")
                or basic.get("profile_picture_url")
                or item.get("photo")
            ),
            "publicIdentifier": basic.get("public_identifier") or item.get("publicIdentifier"),
            "raw": item,
        })
    return normalized


def _extract_email(item, basic):
    """Extract email from direct fields first, then known contact-info containers."""
    candidates = [
        item.get("email"),
        basic.get("email"),
        item.get("contact_info"),
        item.get("contactInfo"),
        basic.get("contact_info"),
        basic.get("contactInfo"),
    ]

    for candidate in candidates:
        direct = _as_email(candidate)
        if direct:
            return direct

        nested = _find_email_in_object(candidate)
        if nested:
            return nested

    return ""


def _as_email(value):
    if not isinstance(value, str):
        return ""
    text = value.strip()
    if not text:
        return ""
    return text if re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", text) else ""


def _find_email_in_object(value):
    if isinstance(value, str):
        match = re.search(r"([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})", value)
        return match.group(1) if match else ""

    if isinstance(value, dict):
        preferred_keys = ["email", "email_address", "emailAddress", "mail", "address"]
        for key in preferred_keys:
            if key in value:
                found = _find_email_in_object(value.get(key))
                if found:
                    return found

        for nested in value.values():
            found = _find_email_in_object(nested)
            if found:
                return found

    if isinstance(value, list):
        for nested in value:
            found = _find_email_in_object(nested)
            if found:
                return found

    return ""


def _extract_skills(item, basic):
    """Collect skills across known actor output variants."""
    raw_skill_sources = []

    for key in ["skills", "top_skills", "topSkills"]:
        if key in item:
            raw_skill_sources.append(item.get(key))
        if key in basic:
            raw_skill_sources.append(basic.get(key))

    skill_names = []
    for source in raw_skill_sources:
        if isinstance(source, list):
            for entry in source:
                if isinstance(entry, str):
                    skill_names.append(entry.strip())
                elif isinstance(entry, dict):
                    name = (
                        entry.get("name")
                        or entry.get("skill")
                        or entry.get("title")
                    )
                    if isinstance(name, str):
                        skill_names.append(name.strip())
        elif isinstance(source, str):
            for part in source.split(","):
                skill_names.append(part.strip())

    explicit_skills = _dedupe_nonempty(skill_names)
    if explicit_skills:
        return explicit_skills

    # Fallback: infer likely skills from profile text when actor does not expose skill list.
    inferred = _infer_skills_from_profile_text(item, basic)
    return _dedupe_nonempty(inferred)


def _dedupe_nonempty(values):
    seen = set()
    output = []
    for value in values:
        if not value:
            continue
        key = value.lower()
        if key in seen:
            continue
        seen.add(key)
        output.append(value)
    return output


def _infer_skills_from_profile_text(item, basic):
    corpus_parts = _build_profile_text_corpus(item, basic)
    if not corpus_parts:
        return []

    contextual = _extract_contextual_skill_phrases(corpus_parts)
    token_based = _extract_technical_tokens(corpus_parts)
    merged = _dedupe_nonempty(contextual + token_based)

    normalized = []
    for skill in merged:
        mapped = _canonicalize_skill(skill)
        if _is_probable_skill(mapped):
            normalized.append(_format_skill_label(mapped))

    return _dedupe_nonempty(normalized)[:30]


def _build_profile_text_corpus(item, basic):
    parts = []
    for value in [
        item.get("headline"),
        item.get("about"),
        basic.get("headline"),
        basic.get("about"),
    ]:
        if isinstance(value, str) and value.strip():
            parts.append(value.strip())

    for exp in item.get("experience", []) if isinstance(item.get("experience"), list) else []:
        if isinstance(exp, dict):
            for key in ["title", "description"]:
                value = exp.get(key)
                if isinstance(value, str) and value.strip():
                    parts.append(value.strip())
    return parts


def _extract_contextual_skill_phrases(text_parts):
    cues = [
        "proficient in", "skilled in", "experienced in", "experience in",
        "experience with", "expertise in", "knowledge of", "working with",
        "hands-on with", "tools like", "technologies like", "using",
        "specialized in", "specialising in", "specializing in", "focus on"
    ]
    candidates = []
    for text in text_parts:
        lower_text = text.lower()
        for cue in cues:
            pattern = rf"{re.escape(cue)}\s+([^.;:\n]+)"
            for match in re.finditer(pattern, lower_text):
                segment = match.group(1)
                candidates.extend(_split_skill_segment(segment))
    return _dedupe_nonempty(candidates)


def _split_skill_segment(segment):
    """Breaks cue segment into likely skill phrases."""
    raw_chunks = re.split(r",|/| and | & |;|\|", segment)
    skills = []

    for chunk in raw_chunks:
        # Capture skills listed after "for", e.g. "... for classification, regression..."
        if " for " in chunk:
            left, right = chunk.split(" for ", 1)
            left_clean = _clean_skill_phrase(left)
            if left_clean:
                skills.append(left_clean)
            for part in re.split(r",| and | & ", right):
                right_clean = _clean_skill_phrase(part)
                if right_clean:
                    skills.append(right_clean)
        else:
            cleaned = _clean_skill_phrase(chunk)
            if not cleaned:
                continue
            skills.append(cleaned)

    return _dedupe_nonempty(skills)


def _clean_skill_phrase(phrase):
    if not phrase:
        return ""
    skill = phrase.strip().lower()
    skill = re.sub(r"\(.*?\)", " ", skill)
    skill = re.sub(r"[^a-z0-9+#\-/.\s]", " ", skill)
    skill = re.sub(r"\s+", " ", skill).strip()

    # Remove generic wrappers and trailing noise words.
    skill = re.sub(r"^(the|a|an)\s+", "", skill)
    skill = re.sub(r"^(effective|impactful|meaningful|practical|modern)\s+", "", skill)
    skill = re.sub(
        r"\s+(tasks?|projects?|applications?|solutions?|workflows?|work|development|storytelling|change)$",
        "",
        skill,
    )
    skill = re.sub(r"\balgorithms?\b", "", skill)
    skill = re.sub(r"\btools?\b", "", skill)
    skill = re.sub(r"\btechniques?\b", "", skill)
    skill = re.sub(r"\s+", " ", skill).strip()
    skill = re.sub(r"\s+algorithms?$", "", skill)
    skill = re.sub(r"\s+tools?$", "", skill)
    skill = re.sub(r"\s+techniques?$", "", skill)
    skill = re.sub(r"^(i|we)\s+(actively\s+)?(explore|work with|use|used|using)\s+", "", skill)
    skill = re.sub(r"^actively\s+", "", skill)

    # Keep short/meaningful phrases only.
    words = skill.split()
    if not words or len(words) > 4:
        return ""
    if len(skill) < 2:
        return ""
    if skill in {"storytelling", "data-driven", "effective", "impactful", "meaningful"}:
        return ""
    return skill


def _extract_technical_tokens(text_parts):
    joined = " ".join(text_parts)
    tokens = re.findall(r"\b[A-Za-z][A-Za-z0-9+#\-.]{1,}\b", joined)

    skill_like = []
    for token in tokens:
        normalized = token.strip().lower()
        if not normalized:
            continue
        if normalized in {"with", "from", "that", "this", "have", "using", "worked"}:
            continue
        # Keep likely technology tokens.
        if any(ch.isdigit() for ch in normalized) or any(ch in normalized for ch in "+#-."):
            skill_like.append(normalized)
    return _dedupe_nonempty(skill_like)


def _canonicalize_skill(skill):
    alias_map = {
        "ml": "machine learning",
        "ai": "artificial intelligence",
        "genai": "generative ai",
        "llm": "large language models",
        "postgres": "postgresql",
        "sklearn": "scikit-learn",
        "k8s": "kubernetes",
    }
    return alias_map.get(skill, skill)


def _is_probable_skill(skill):
    if not skill or len(skill) < 2:
        return False
    if skill in {"for", "with", "using", "knowledge", "experience"}:
        return False
    if skill in {"storytelling", "data-driven"}:
        return False
    return True


def _format_skill_label(skill):
    special = {
        "ai": "AI",
        "nlp": "NLP",
        "sql": "SQL",
        "aws": "AWS",
        "gcp": "GCP",
        "llm": "LLM",
        "api": "API",
        "scikit-learn": "Scikit-learn",
        "postgresql": "PostgreSQL",
        "power bi": "Power BI",
        "generative ai": "Generative AI",
    }
    if skill in special:
        return special[skill]
    return " ".join(part.capitalize() for part in skill.split())

def validate_linkedin_urls(raw_text):
    valid = []
    for line in raw_text.strip().split("\n"):
        entry = line.strip()
        if not entry:
            continue
        if "linkedin.com/in/" in entry:
            if not entry.startswith("http"):
                entry = "https://" + entry
            valid.append(entry)
        elif "/" not in entry and "." not in entry and len(entry) > 2:
            valid.append("https://www.linkedin.com/in/" + entry)
        else:
            print("Skipping: " + entry)
    return valid
