# LinkedIn Scraper

Simple Flask + MongoDB app to scrape one LinkedIn profile URL per run using Apify.

## Prerequisites
- Python 3.10+
- Apify account + token
- MongoDB Atlas cluster + DB user

## Setup
1. Create and activate virtual env (`POC`):
```powershell
python -m venv POC
.\POC\Scripts\Activate.ps1
```

2. Install dependencies:
```powershell
pip install -r requirements.txt
```

3. Create `.env` in project root:
```env
APIFY_TOKEN=your_apify_token
MONGO_URI=your_mongodb_connection_string
```

## Run
1. Start backend:
```powershell
python backend/app.py
```

2. Open in browser:
- `http://127.0.0.1:5000`

## Notes
- App currently accepts exactly one LinkedIn profile URL per run.
- Frontend is served by Flask from `frontend/`.
