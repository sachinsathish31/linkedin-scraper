// script.js
// This file handles ALL frontend logic:
// - Reading URLs from the textarea
// - Calling the Flask API
// - Displaying results as profile cards
// - Exporting to CSV and JSON

// ─────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────

// The base URL of your Flask backend.
// When running locally, Flask runs on port 5000.
const API_BASE = "http://127.0.0.1:5000";

// Store scraped profiles in memory for export features
let allProfiles = [];
let selectedProfileIndex = 0;
let autofillAnimationToken = 0;
let scrapeButtonLockedWidth = "";


// ─────────────────────────────────────────────
// ON PAGE LOAD
// ─────────────────────────────────────────────

// When the webpage finishes loading, run these functions immediately
window.addEventListener("DOMContentLoaded", () => {
  /* <!-- ANIMATION --> */
  setSidebarProgress(18);
  checkServerHealth();   // Ping the backend to see if it's running
  loadAllProfiles();     // Load any previously scraped profiles from MongoDB
  setupUrlCounter();     // Set up the live URL counter
  setupProfileSkillsEditor();
});


// ─────────────────────────────────────────────
// HEALTH CHECK
// ─────────────────────────────────────────────

/**
 * Pings the /api/health endpoint to check if the backend is running.
 * Updates the status pill in the header.
 */
async function checkServerHealth() {
  const statusEl = document.getElementById("serverStatus");

  try {
    const response = await fetch(`${API_BASE}/api/health`);

    if (response.ok) {
      statusEl.textContent = "API Online";
      statusEl.style.color = "var(--white)";
      document.querySelector(".status-dot").style.background = "var(--silver)";
      setSidebarProgress(34);
    } else {
      throw new Error("Server responded with error");
    }

  } catch (error) {
    statusEl.textContent = "API Offline";
    statusEl.style.color = "var(--err)";
    document.querySelector(".status-dot").style.background = "var(--err)";
    document.querySelector(".status-dot").style.animation = "none";
    setSidebarProgress(24);
  }
}


// ─────────────────────────────────────────────
// URL COUNTER (live feedback)
// ─────────────────────────────────────────────

/**
 * Watches the textarea in real-time and shows how many valid LinkedIn URLs
 * the user has pasted.
 */
function setupUrlCounter() {
  const input = document.getElementById("urlInput");
  const counter = document.getElementById("urlCounter");

  input.addEventListener("input", () => {
    const urls = getValidUrls(input.value);
    const count = urls.length;
    if (count === 0) {
      counter.textContent = "No valid LinkedIn profile URL detected";
      counter.style.color = "var(--silver)";
    } else if (count === 1) {
      counter.textContent = "Ready: 1 URL detected";
      counter.style.color = "var(--white)";
    } else {
      counter.textContent = `Only one URL allowed. Found ${count}.`;
      counter.style.color = "var(--err)";
    }
  });
}

/**
 * Parses the textarea and returns only valid LinkedIn profile URLs.
 * @param {string} rawText - The raw text from the textarea
 * @returns {string[]} - Array of valid LinkedIn URLs
 */
function getValidUrls(rawText) {
  return String(rawText || "")
    .split(/\s+/)
    .map(line => line.trim())
    .filter(line => line.includes("linkedin.com/in/"));
}


// ─────────────────────────────────────────────
// MAIN SCRAPING FUNCTION
// ─────────────────────────────────────────────

/**
 * Called when the user clicks "Scrape Profiles".
 * 1. Validates URLs
 * 2. Sends POST request to /api/scrape
 * 3. Displays results
 */
async function startScraping() {
  const input = document.getElementById("urlInput");
  const rawText = input.value.trim();

  const validUrls = getValidUrls(rawText);

  if (validUrls.length !== 1) {
    if (validUrls.length === 0) {
      showLog("err", "No valid LinkedIn URL found. URL must contain 'linkedin.com/in/'.");
    } else {
      showLog("err", `Only one URL is allowed per run. Found ${validUrls.length}.`);
    }
    return;
  }

  setLoadingState(true);
  /* <!-- ANIMATION --> */
  setSidebarProgress(48);
  clearLog();
  showLog("info", "Starting scrape for 1 profile...");
  showLog("info", "Sending request to Apify. This may take 1-3 minutes.");

  try {
    const startTime = Date.now();

    const response = await fetch(`${API_BASE}/api/scrape`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: rawText })
    });

    const data = await response.json();
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

    if (!response.ok) {
      showLog("err", `Error: ${data.error}`);
      /* <!-- ANIMATION --> */
      flashScrapeButton("error");
      setLoadingState(false);
      setSidebarProgress(56);
      return;
    }

    showLog("ok", `Scraped ${data.profiles.length} profile in ${elapsed}s`);
    showLog("ok", `Saved: ${data.database_summary.saved} new | Updated: ${data.database_summary.updated}`);

    updateStats(
      data.profiles.length,
      data.database_summary.saved,
      null
    );

    displayProfiles(data.profiles);
    await loadAllProfiles(false);
    /* <!-- ANIMATION --> */
    flashScrapeButton("success");
    setSidebarProgress(100);

  } catch (error) {
    showLog("err", `Network error: ${error.message}`);
    showLog("warn", "Check backend status. Run: python backend/app.py");
    /* <!-- ANIMATION --> */
    flashScrapeButton("error");
    setSidebarProgress(56);
  }

  setLoadingState(false);
}
async function loadAllProfiles(render = true) {
  try {
    const response = await fetch(`${API_BASE}/api/profiles`);
    const data = await response.json();

    if (data.success) {
      allProfiles = data.profiles;
      syncProfileBuilder(data.profiles);

      // Update the total count stat
      document.getElementById("statTotal").textContent = data.count;

      if (render && data.profiles.length > 0) {
        displayProfiles(data.profiles);
      }
      setSidebarProgress(data.profiles.length > 0 ? 82 : 64);
    }

  } catch (error) {
    // Backend might not be running yet. Silently fail on initial load.
    console.warn("Could not load profiles:", error.message);
  }
}


// ─────────────────────────────────────────────
// DISPLAY PROFILE CARDS
// ─────────────────────────────────────────────

/**
 * Takes an array of profile objects and renders them as cards in the grid.
 * @param {Object[]} profiles - Array of scraped LinkedIn profile objects
 */
function displayProfiles(profiles) {
  const grid    = document.getElementById("profilesGrid");
  const section = document.getElementById("resultsSection");
  const countBadge = document.getElementById("resultsCount");

  allProfiles = profiles;
  syncProfileBuilder(profiles);
  countBadge.textContent = profiles.length;
  section.style.display = "block";

  if (profiles.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1/-1">
        <p>No profiles available. Enter one URL above and run scrape.</p>
      </div>`;
    return;
  }

  // Build HTML for all cards
  grid.innerHTML = profiles.map((p, i) => buildProfileCard(p, i)).join("");
}

/**
 * Builds the HTML for a single profile card.
 * @param {Object} profile - A scraped LinkedIn profile object
 * @param {number} index   - The index (for animation delay)
 * @returns {string} HTML string
 */
function buildProfileCard(profile, index) {
  const snap = getProfileSnapshot(profile);
  const skills = snap.skills;
  const name = snap.fullName || "Unknown Name";
  const headline = snap.headline || "";
  const location = snap.location || "";
  const company = snap.company || "";
  const url = snap.linkedInUrl || "#";
  const imgUrl = snap.profileImageUrl || "";
  const followerInfo = snap.followerCount ? `${formatCount(snap.followerCount)} followers` : "";
  const scrapedAt = profile.scraped_at
    ? new Date(profile.scraped_at).toLocaleDateString()
    : "N/A";

  // Generate avatar initials as fallback
  const initials = name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase() || "?";

  // Build avatar HTML
  const avatarHTML = imgUrl
    ? `<img src="${imgUrl}" alt="${name}" onerror="this.style.display='none';this.parentElement.textContent='${initials}'">`
    : initials;

  return `
    <div class="profile-card" style="animation-delay: ${index * 60}ms">
      <div class="card-top">
        <div class="avatar">${avatarHTML}</div>
        <div>
          <div class="card-name">${escHtml(name)}</div>
          <div class="card-headline">${escHtml(headline)}</div>
        </div>
      </div>

      <div class="card-meta">
        ${company  ? `<div class="meta-row"><span class="meta-icon">Company</span>${escHtml(company)}</div>` : ""}
        ${location ? `<div class="meta-row"><span class="meta-icon">Location</span>${escHtml(location)}</div>` : ""}
        ${followerInfo ? `<div class="meta-row"><span class="meta-icon">Followers</span>${escHtml(followerInfo)}</div>` : ""}
        ${skills.length ? `<div class="meta-row"><span class="meta-icon">Skills</span>${escHtml(skills.slice(0, 4).join(", "))}</div>` : ""}
      </div>

      <div class="card-divider"></div>

      <div class="card-footer">
        <div class="scraped-badge">Scraped ${scrapedAt}</div>
        <a href="${url}" target="_blank" rel="noopener" class="view-link">
          View Profile
        </a>
      </div>
    </div>`;
}

/**
 * Escapes HTML special characters to prevent XSS attacks.
 * This is important when displaying data from external sources.
 */
function escHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getProfileSnapshot(profile) {
  const raw = profile.raw && typeof profile.raw === "object" ? profile.raw : {};
  const basicInfo = (profile.basic_info && typeof profile.basic_info === "object")
    ? profile.basic_info
    : ((raw.basic_info && typeof raw.basic_info === "object") ? raw.basic_info : {});
  const locationObj = (basicInfo.location && typeof basicInfo.location === "object") ? basicInfo.location : {};

  const experience = Array.isArray(profile.experience)
    ? profile.experience
    : (Array.isArray(raw.experience) ? raw.experience : []);
  const education = Array.isArray(profile.education)
    ? profile.education
    : (Array.isArray(raw.education) ? raw.education : []);

  return {
    fullName: profile.fullName || profile.name || basicInfo.fullname || "",
    headline: profile.headline || profile.title || basicInfo.headline || "",
    about: profile.about || basicInfo.about || "",
    email: profile.email || basicInfo.email || findEmailInAnyContactSource(profile, raw, basicInfo),
    linkedInUrl: profile.linkedInUrl || basicInfo.profile_url || profile.profileUrl || profile.url || raw.profileUrl || "",
    profileImageUrl: profile.profileImageUrl || basicInfo.profile_picture_url || profile.photo || "",
    location: profile.location || locationObj.full || locationObj.city || profile.city || "",
    company: profile.currentJobCompanyName || basicInfo.current_company || profile.company || "",
    followerCount: profile.followerCount || basicInfo.follower_count || "",
    connectionCount: profile.connectionCount || basicInfo.connection_count || "",
    publicIdentifier: profile.publicIdentifier || basicInfo.public_identifier || "",
    skills: getProfileSkills(profile),
    experience: experience,
    education: education,
  };
}

function findEmailInAnyContactSource(profile, raw, basicInfo) {
  const candidates = [
    profile.contact_info,
    profile.contactInfo,
    basicInfo.contact_info,
    basicInfo.contactInfo,
    raw.contact_info,
    raw.contactInfo,
  ];

  for (const candidate of candidates) {
    const email = extractEmailDeep(candidate);
    if (email) return email;
  }
  return "";
}

function extractEmailDeep(value) {
  if (typeof value === "string") {
    const match = value.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    return match ? match[0] : "";
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractEmailDeep(item);
      if (found) return found;
    }
    return "";
  }

  if (value && typeof value === "object") {
    const preferredKeys = ["email", "email_address", "emailAddress", "mail", "address"];
    for (const key of preferredKeys) {
      if (key in value) {
        const found = extractEmailDeep(value[key]);
        if (found) return found;
      }
    }
    for (const nested of Object.values(value)) {
      const found = extractEmailDeep(nested);
      if (found) return found;
    }
  }

  return "";
}

function renderDetectedDataSummary(snap) {
  const el = document.getElementById("profileDataSummary");
  if (!el) return;

  const topExperience = snap.experience.slice(0, 4)
    .map(exp => `${exp.title || "Role"}${exp.company ? ` @ ${exp.company}` : ""}`);
  const topEducation = snap.education.slice(0, 3)
    .map(edu => `${edu.school || "School"}${edu.degree ? ` - ${edu.degree}` : ""}`);

  el.innerHTML = `
    <div><strong>Public ID:</strong> ${escHtml(snap.publicIdentifier || "N/A")}</div>
    <div><strong>Followers:</strong> ${escHtml(formatCount(snap.followerCount) || "N/A")}</div>
    <div><strong>Connections:</strong> ${escHtml(formatCount(snap.connectionCount) || "N/A")}</div>
    <div><strong>Skills Detected:</strong> ${escHtml(snap.skills.join(", ") || "None")}</div>
    <div><strong>Top Experience:</strong> ${escHtml(topExperience.join(" | ") || "N/A")}</div>
    <div><strong>Top Education:</strong> ${escHtml(topEducation.join(" | ") || "N/A")}</div>
  `;
}

function getProfileSkills(profile) {
  const basicInfo = profile.basic_info || profile.raw?.basic_info || {};
  const candidate = profile.skills || basicInfo.top_skills || profile.top_skills || profile.raw?.top_skills || [];

  if (Array.isArray(candidate)) {
    return dedupeSkills(candidate.map(item => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") return (item.name || item.skill || item.title || "").trim();
      return "";
    }));
  }

  if (typeof candidate === "string") {
    return dedupeSkills(candidate.split(",").map(v => v.trim()));
  }

  const inferred = inferSkillsFromTextClient(profile);
  return dedupeSkills(inferred);
}

function dedupeSkills(skills) {
  const seen = new Set();
  const result = [];
  skills.forEach(skill => {
    if (!skill) return;
    const key = skill.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(skill);
  });
  return result;
}

function inferSkillsFromTextClient(profile) {
  const basicInfo = profile.basic_info || profile.raw?.basic_info || {};
  const textParts = [
    profile.headline, profile.about,
    basicInfo.headline, basicInfo.about
  ].filter(Boolean).map(v => String(v));

  const exp = Array.isArray(profile.experience) ? profile.experience : [];
  exp.forEach(item => {
    if (!item || typeof item !== "object") return;
    ["title", "description"].forEach(key => {
      if (item[key]) textParts.push(String(item[key]));
    });
  });

  if (!textParts.length) return [];

  const contextual = extractContextualSkillPhrasesClient(textParts);
  const tokenBased = extractTechnicalTokensClient(textParts);

  return dedupeSkills(
    [...contextual, ...tokenBased]
      .map(skill => canonicalizeSkillClient(skill))
      .filter(skill => isProbableSkillClient(skill))
      .map(skill => formatSkillLabelClient(skill))
  ).slice(0, 30);
}

function extractContextualSkillPhrasesClient(textParts) {
  const cues = [
    "proficient in", "skilled in", "experienced in", "experience in",
    "experience with", "expertise in", "knowledge of", "working with",
    "hands-on with", "tools like", "technologies like", "using",
    "specialized in", "specialising in", "specializing in", "focus on"
  ];

  const found = [];
  textParts.forEach(text => {
    const lower = text.toLowerCase();
    cues.forEach(cue => {
      const rx = new RegExp(`${escapeRegexClient(cue)}\\s+([^.;:\\n]+)`, "g");
      let match;
      while ((match = rx.exec(lower)) !== null) {
        found.push(...splitSkillSegmentClient(match[1]));
      }
    });
  });

  return dedupeSkills(found);
}

function splitSkillSegmentClient(segment) {
  const chunks = segment.split(/,|\/| and | & |;|\|/g);
  const out = [];

  chunks.forEach(chunk => {
    if (chunk.includes(" for ")) {
      const [left, right] = chunk.split(" for ", 2);
      const leftClean = cleanSkillPhraseClient(left);
      if (leftClean) out.push(leftClean);

      right.split(/,| and | & /g).forEach(part => {
        const rightClean = cleanSkillPhraseClient(part);
        if (rightClean) out.push(rightClean);
      });
      return;
    }

    const cleaned = cleanSkillPhraseClient(chunk);
    if (!cleaned) return;
    out.push(cleaned);
  });

  return dedupeSkills(out);
}

function cleanSkillPhraseClient(phrase) {
  if (!phrase) return "";
  let skill = String(phrase).trim().toLowerCase();
  skill = skill.replace(/\(.*?\)/g, " ");
  skill = skill.replace(/[^a-z0-9+#\-/.\s]/g, " ");
  skill = skill.replace(/\s+/g, " ").trim();
  skill = skill.replace(/^(the|a|an)\s+/, "");
  skill = skill.replace(/^(effective|impactful|meaningful|practical|modern)\s+/, "");
  skill = skill.replace(/\s+(tasks?|projects?|applications?|solutions?|workflows?|work|development|storytelling|change)$/g, "");
  skill = skill.replace(/\balgorithms?\b/g, "");
  skill = skill.replace(/\btools?\b/g, "");
  skill = skill.replace(/\btechniques?\b/g, "");
  skill = skill.replace(/\s+/g, " ").trim();
  skill = skill.replace(/\s+algorithms?$/g, "");
  skill = skill.replace(/\s+tools?$/g, "");
  skill = skill.replace(/\s+techniques?$/g, "");
  skill = skill.replace(/^(i|we)\s+(actively\s+)?(explore|work with|use|used|using)\s+/g, "");
  skill = skill.replace(/^actively\s+/g, "");

  const words = skill.split(" ").filter(Boolean);
  if (!words.length || words.length > 4) return "";
  if (skill.length < 2) return "";
  if (["storytelling", "data-driven", "effective", "impactful", "meaningful"].includes(skill)) return "";
  return skill;
}

function extractTechnicalTokensClient(textParts) {
  const joined = textParts.join(" ");
  const tokens = joined.match(/\b[A-Za-z][A-Za-z0-9+#\-.]{1,}\b/g) || [];
  const out = [];

  tokens.forEach(token => {
    const t = token.toLowerCase();
    if (["with", "from", "that", "this", "have", "using", "worked"].includes(t)) return;
    if (/[0-9+#\-.]/.test(t)) out.push(t);
  });
  return dedupeSkills(out);
}

function canonicalizeSkillClient(skill) {
  const aliases = {
    "ml": "machine learning",
    "ai": "artificial intelligence",
    "genai": "generative ai",
    "llm": "large language models",
    "postgres": "postgresql",
    "sklearn": "scikit-learn",
    "k8s": "kubernetes"
  };
  return aliases[skill] || skill;
}

function isProbableSkillClient(skill) {
  if (!skill || skill.length < 2) return false;
  if (["for", "with", "using", "knowledge", "experience"].includes(skill)) return false;
  return true;
}

function formatSkillLabelClient(skill) {
  const special = {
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
    "generative ai": "Generative AI"
  };
  if (special[skill]) return special[skill];
  return skill.split(" ").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function escapeRegexClient(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function syncProfileBuilder(profiles) {
  const builder = document.getElementById("profileBuilder");
  const select = document.getElementById("profileSelect");

  if (!profiles || profiles.length === 0) {
    builder.style.display = "none";
    select.innerHTML = "";
    selectedProfileIndex = 0;
    return;
  }

  builder.style.display = "block";
  select.innerHTML = profiles.map((profile, idx) => {
    const basicInfo = profile.basic_info || {};
    const name = profile.fullName || profile.name || basicInfo.fullname || `Profile ${idx + 1}`;
    const headline = profile.headline || basicInfo.headline || "";
    const shortHeadline = headline ? ` - ${headline.slice(0, 44)}` : "";
    return `<option value="${idx}">${escHtml(name + shortHeadline)}</option>`;
  }).join("");

  if (selectedProfileIndex >= profiles.length) selectedProfileIndex = 0;
  select.value = String(selectedProfileIndex);
  autofillUserProfile(selectedProfileIndex);
}

function onProfileSelectChange() {
  const select = document.getElementById("profileSelect");
  selectedProfileIndex = Number(select.value || 0);
  autofillUserProfile(selectedProfileIndex);
}

function autofillUserProfile(index) {
  const profile = allProfiles[index];
  if (!profile) return;
  const snap = getProfileSnapshot(profile);
  const thisToken = ++autofillAnimationToken;
  const experienceText = snap.experience.map(exp => `${exp.title || ""} @ ${exp.company || ""}`.trim()).filter(Boolean).slice(0, 6).join("\n");
  const educationText = snap.education.map(edu => `${edu.school || ""}${edu.degree ? ` - ${edu.degree}` : ""}`.trim()).filter(Boolean).slice(0, 5).join("\n");

  /* <!-- ANIMATION --> */
  const typingJobs = [
    typewriterFillField("pfName", snap.fullName || "", thisToken),
    typewriterFillField("pfHeadline", snap.headline || "", thisToken),
    typewriterFillField("pfCompany", snap.company || "", thisToken),
    typewriterFillField("pfLocation", snap.location || "", thisToken),
    typewriterFillField("pfEmail", snap.email || "", thisToken),
    typewriterFillField("pfLinkedin", snap.linkedInUrl || "", thisToken),
    typewriterFillField("pfFollowers", formatCount(snap.followerCount), thisToken),
    typewriterFillField("pfConnections", formatCount(snap.connectionCount), thisToken),
    typewriterFillField("pfAbout", snap.about || "", thisToken),
    typewriterFillField("pfSkills", snap.skills.join(", "), thisToken),
    typewriterFillField("pfPublicId", snap.publicIdentifier || "", thisToken),
    typewriterFillField("pfExperience", experienceText, thisToken),
    typewriterFillField("pfEducation", educationText, thisToken),
  ];

  Promise.all(typingJobs).then(() => {
    if (thisToken === autofillAnimationToken) {
      setSidebarProgress(92);
    }
  });

  renderSkillsPreview(snap.skills);
  renderDetectedDataSummary(snap);
}

function formatCount(value) {
  if (value === null || value === undefined || value === "") return "";
  const asNumber = Number(value);
  if (!Number.isNaN(asNumber)) return asNumber.toLocaleString();
  return String(value);
}

function setupProfileSkillsEditor() {
  const skillInput = document.getElementById("pfSkills");
  if (!skillInput) return;

  skillInput.addEventListener("input", () => {
    const skills = dedupeSkills(skillInput.value.split(",").map(v => v.trim()));
    renderSkillsPreview(skills);
  });
}

function renderSkillsPreview(skills) {
  const preview = document.getElementById("skillsPreview");
  if (!preview) return;
  if (!skills.length) {
    preview.innerHTML = `<span class="skill-chip">No skills detected</span>`;
    return;
  }
  preview.innerHTML = skills.map(skill => `<span class="skill-chip">${escHtml(skill)}</span>`).join("");
}


// ─────────────────────────────────────────────
// STATUS LOG (terminal-style feedback)
// ─────────────────────────────────────────────

/**
 * Shows a log message in the terminal-style status panel.
 * @param {"info"|"ok"|"err"|"warn"} type - Message type (controls color)
 * @param {string} message - The message to display
 */
function showLog(type, message) {
  const panel = document.getElementById("statusPanel");
  panel.style.display = "block";

  const time = new Date().toLocaleTimeString("en-US", { hour12: false });

  const line = document.createElement("div");
  line.className = `log-line ${type}`;
  line.innerHTML = `<span class="ts">[${time}]</span><span class="msg">${message}</span>`;

  panel.appendChild(line);

  // Auto-scroll to the bottom
  panel.scrollTop = panel.scrollHeight;
}

function clearLog() {
  const panel = document.getElementById("statusPanel");
  panel.innerHTML = "";
  panel.style.display = "none";
}


// ─────────────────────────────────────────────
// STATS BAR
// ─────────────────────────────────────────────

/**
 * Updates the stats cards (scraped, saved, total).
 * @param {number|null} scraped
 * @param {number|null} saved
 * @param {number|null} total
 */
function updateStats(scraped, saved, total) {
  const bar = document.getElementById("statsBar");
  bar.style.display = "grid";

  if (scraped !== null) document.getElementById("statScraped").textContent = scraped;
  if (saved   !== null) document.getElementById("statSaved").textContent   = saved;
  if (total   !== null) document.getElementById("statTotal").textContent   = total;
}


// ─────────────────────────────────────────────
// LOADING STATE
// ─────────────────────────────────────────────

/**
 * Sets the button and UI to loading/idle state.
 * @param {boolean} isLoading
 */
function setLoadingState(isLoading) {
  const btn     = document.getElementById("scrapeBtn");
  const btnText = document.getElementById("btnText");
  const spinner = document.getElementById("spinner");

  /* <!-- ANIMATION --> */
  if (isLoading && !scrapeButtonLockedWidth) {
    scrapeButtonLockedWidth = `${btn.offsetWidth}px`;
    btn.style.width = scrapeButtonLockedWidth;
  }

  if (!isLoading) {
    scrapeButtonLockedWidth = "";
    btn.style.width = "";
  }

  btn.disabled          = isLoading;
  spinner.style.display = "none";
  btn.classList.toggle("is-loading", isLoading);
  btnText.textContent   = isLoading ? "SCANNING" : "Scrape Profiles";
}

/* <!-- ANIMATION --> */
function flashScrapeButton(state) {
  const btn = document.getElementById("scrapeBtn");
  if (!btn) return;
  btn.classList.remove("flash-success", "flash-error");
  const className = state === "success" ? "flash-success" : "flash-error";
  btn.classList.add(className);
  setTimeout(() => btn.classList.remove(className), 420);
}

/* <!-- ANIMATION --> */
function setSidebarProgress(percent) {
  const fill = document.getElementById("sidebarProgressFill");
  if (!fill) return;
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  fill.style.height = `${clamped}%`;
}

/* <!-- ANIMATION --> */
function typewriterFillField(elementId, finalValue, token) {
  const el = document.getElementById(elementId);
  if (!el) return Promise.resolve();

  const value = String(finalValue || "");
  const speedMs = 15;
  el.value = "";

  if (!value.length) {
    triggerFieldCompleteFlash(el);
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let idx = 0;
    const tick = () => {
      if (token !== autofillAnimationToken) return resolve();
      idx += 1;
      el.value = value.slice(0, idx);
      el.dispatchEvent(new Event("input", { bubbles: true }));

      if (idx < value.length) {
        setTimeout(tick, speedMs);
      } else {
        triggerFieldCompleteFlash(el);
        resolve();
      }
    };
    setTimeout(tick, speedMs);
  });
}

/* <!-- ANIMATION --> */
function triggerFieldCompleteFlash(el) {
  el.classList.remove("field-complete-flash");
  void el.offsetWidth;
  el.classList.add("field-complete-flash");
}


// ─────────────────────────────────────────────
// JSON MODAL
// ─────────────────────────────────────────────

/** Shows the raw JSON output of all profiles in a modal. */
function showAllJson() {
  if (allProfiles.length === 0) {
    alert("No profiles to show. Scrape some profiles first!");
    return;
  }
  const profile = allProfiles[selectedProfileIndex] || allProfiles[0];
  const snap = getProfileSnapshot(profile);
  const report = [
    "PROFILE DETAIL REPORT",
    "====================",
    `Name: ${snap.fullName || "N/A"}`,
    `Headline: ${snap.headline || "N/A"}`,
    `Company: ${snap.company || "N/A"}`,
    `Location: ${snap.location || "N/A"}`,
    `Public ID: ${snap.publicIdentifier || "N/A"}`,
    `LinkedIn: ${snap.linkedInUrl || "N/A"}`,
    `Email: ${snap.email || "N/A"}`,
    `Followers: ${formatCount(snap.followerCount) || "N/A"}`,
    `Connections: ${formatCount(snap.connectionCount) || "N/A"}`,
    `Skills: ${snap.skills.join(", ") || "None"}`,
    "",
    "About:",
    snap.about || "N/A",
    "",
    "Top Experience:",
    ...(snap.experience.slice(0, 8).map(exp => `- ${exp.title || "Role"}${exp.company ? ` @ ${exp.company}` : ""}`) || ["- N/A"]),
    "",
    "Top Education:",
    ...(snap.education.slice(0, 6).map(edu => `- ${edu.school || "School"}${edu.degree ? ` - ${edu.degree}` : ""}`) || ["- N/A"]),
    "",
    "RAW JSON",
    "========",
    JSON.stringify(profile, null, 2)
  ].join("\n");

  document.getElementById("jsonContent").textContent = report;

  document.getElementById("jsonModal").classList.add("open");
}

function closeJson() {
  document.getElementById("jsonModal").classList.remove("open");
}

// Close modal if user clicks outside the modal box
document.getElementById("jsonModal").addEventListener("click", function(e) {
  if (e.target === this) closeJson();
});


// ─────────────────────────────────────────────
// CSV EXPORT
// ─────────────────────────────────────────────

/**
 * Exports all scraped profiles to a CSV file and triggers a download.
 * Useful for opening in Excel or Google Sheets.
 */
function exportCSV() {
  if (allProfiles.length === 0) {
    alert("No profiles to export. Scrape some profiles first!");
    return;
  }

  // Define which fields to include in the CSV
  const fields = [
    "fullName", "headline", "location",
    "currentJobCompanyName", "linkedInUrl", "skills", "scraped_at"
  ];

  // Build header row
  const header = fields.join(",");

  // Build data rows
  const rows = allProfiles.map(p => {
    const basicInfo = p.basic_info || {};
    return fields.map(field => {
      const val = p[field]
        || (field === "fullName" ? basicInfo.fullname : "")
        || (field === "headline" ? basicInfo.headline : "")
        || (field === "location" ? (basicInfo.location?.full || basicInfo.location?.city || "") : "")
        || (field === "currentJobCompanyName" ? basicInfo.current_company : "")
        || (field === "linkedInUrl" ? basicInfo.profile_url : "")
        || (field === "skills" ? getProfileSkills(p).join(", ") : "")
        || "";
      // Wrap in quotes and escape any quotes inside the value
      return `"${String(val).replace(/"/g, '""')}"`;
    }).join(",");
  });

  const csvContent = [header, ...rows].join("\n");

  // Create a blob and trigger download
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url  = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `linkedin_profiles_${Date.now()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}



