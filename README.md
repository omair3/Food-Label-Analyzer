# Food Label Analyzer

A web-based tool that helps users analyze food labels for health risks. You can type ingredient lists or upload images of labels (PNG, JPG, BMP), and the app checks for harmful ingredients using Open Food Facts data. It also provides friendly health insights powered by Gemini AI.

## What It Does
- Scans text or images to extract ingredients using OCR (Optical Character Recognition).
- Identifies potential health risks (e.g., palm oil, aspartame) by querying Open Food Facts.
- Generates simple, engaging explanations about flagged ingredients or confirms if the product is safe.
- Logs all actions for debugging (in development mode).

## Tech Stack
- **Backend**: Node.js with Express for the server.
- **File Handling**: Multer for uploading images.
- **APIs**: node-fetch for HTTP requests, OCR.space for image-to-text, and Gemini API for explanations.
- **Templating**: EJS for dynamic HTML rendering.
- **Styling**: Tailwind CSS for responsive design, with custom CSS in `styles.css`.
- **Utilities**: FormData, fs, path, and marked for Markdown processing.
- **Environment**: dotenv for managing API keys.

## How to Test It
1. **Install Node.js**:
   - Download and install Node.js from [nodejs.org](https://nodejs.org).

2. **Clone the Repository**:
   - In your terminal, type: `git clone https://github.com/omair3/Food-Label-Analyzer.git`
   - Open the folder in your code editor (e.g., VS Code).

3. **Install Dependencies**:
   - Run: `npm init -y` (if not already done), then `npm install express multer node-fetch form-data fs marked dotenv`

4. **Set Up Environment Variables**:
   - Create a `.env` file in the project folder.
   - Add your API keys:
