// Load environment variables from .env file
require('dotenv').config();
const express = require('express');
const multer = require('multer');
const fetch = require('node-fetch');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
const marked = require('marked');

const app = express();

// Set up file storage for uploads
const storage = multer.diskStorage({
  destination: 'uploads/',
  filename: (req, file, cb) => {
    cb(null, file.originalname); // Keep the original filename
  }
});
const upload = multer({ 
  storage: storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/bmp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true); // Accept the file if type is okay
    } else {
      cb(new Error('Invalid file type. Only PNG, JPG, or BMP allowed.')); // Reject if type is wrong
    }
  }
});
const LOGFILE = path.join(__dirname, 'logs', 'app.log'); // Path for log file

// Simple logging function to track what's happening
function log(msg) {
  const time = new Date().toISOString();
  const line = `[${time}] ${msg}\n`;
  console.log(line.trim());
  try {
    fs.appendFileSync(LOGFILE, line); // Write to log file
  } catch (e) {
    console.error('Log write failed:', e.message); // Handle log write errors
  }
}

// Check if API keys are set
if (!process.env.OCR_API_KEY) log('ERROR: OCR_API_KEY missing in .env');
if (!process.env.GEMINI_API_KEY) log('ERROR: GEMINI_API_KEY missing in .env');

// Set up middleware
app.set('view engine', 'ejs');
app.use(express.static('public'));
app.use(express.urlencoded({ extended: true }));

// Landing page route
app.get('/', (req, res) => {
  res.render('landing'); // Show the landing page
});

// Analyzer page route
app.get('/analyze', (req, res) => {
  res.render('index', { result: null, error: null, errorDetails: null }); // Load analyzer with no data
});

// About page route
app.get('/about', (req, res) => {
  res.render('about', { success: req.query.success === 'true' }); // Show about page with success flag
});

// Contact form route
app.post('/contact', (req, res) => {
  log(`Contact form submission: Name=${req.body.name}, Email=${req.body.email}, Message=${req.body.message}`);
  res.redirect('/about?success=true'); // Redirect after form submit
});

// Function to process image with OCR
async function doOCR(filePath, originalFilename) {
  log(`OCR: Processing file ${filePath} (original: ${originalFilename})`);
  const form = new FormData();
  form.append('apikey', process.env.OCR_API_KEY || '');
  form.append('language', 'eng');
  const ext = path.extname(originalFilename).toLowerCase().replace('.', '');
  const fileType = ext === 'jpg' ? 'jpeg' : ext;
  form.append('filetype', fileType || 'png');
  form.append('file', fs.createReadStream(filePath));

  try {
    const res = await fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      body: form,
      headers: form.getHeaders(),
      timeout: 15000 // Give it 15 seconds to respond
    });
    const text = await res.text();
    if (!res.ok) {
      log(`OCR ERROR: status=${res.status}, response=${text.slice(0, 500)}`);
      throw new Error(`OCR failed with status ${res.status}`);
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      log(`OCR: Invalid JSON: ${text.slice(0, 500)}`);
      throw new Error('OCR returned invalid response');
    }
    if (json.OCRExitCode !== 1 || !json.ParsedResults?.[0]?.ParsedText) {
      log(`OCR: Failed or empty result, OCRExitCode=${json.OCRExitCode}, ErrorMessage=${json.ErrorMessage || 'none'}, ErrorDetails=${json.ErrorDetails || 'none'}`);
      throw new Error(json.ErrorMessage || 'OCR returned no text. Ensure the image is clear, contains readable text, and is in PNG, JPG, or BMP format.');
    }
    log(`OCR: Got text (first 200 chars): ${json.ParsedResults[0].ParsedText.slice(0, 200) || 'none'}`);
    return json.ParsedResults[0].ParsedText;
  } catch (err) {
    log(`OCR EXCEPTION: ${err.message}`);
    throw err;
  }
}

// Check ingredients against Open Food Facts
async function checkIngredients(ingredients) {
  log(`OFF: Checking ingredients: ${ingredients.slice(0, 200)}`);
  const terms = ingredients
    .replace(/\(.*?\)/g, '') // Strip out stuff in parentheses
    .split(/[,;\n]/)
    .map(t => t.trim())
    .filter(Boolean); // Split into terms and clean them up
  log(`OFF: Parsed terms: ${terms.join(', ')}`);

  const harmfulPatterns = /palm oil|aspartame|E621|monosodium glutamate|high fructose corn syrup|sodium benzoate|lactose|artificial flavor|egg whites/i;

  const promises = terms.map(async (term) => {
    if (harmfulPatterns.test(term)) {
      log(`OFF: Flagged ${term} (term match)`);
      return { term, flagged: true };
    }

    const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(term)}&search_simple=1&action=process&json=1`;
    log(`OFF: Searching ${term}`);
    try {
      const json = await fetchWithRetry(url);
      const product = json.products?.[0];
      const flagged = !!product?.additives_tags?.length || harmfulPatterns.test(product?.ingredients_text || '');
      if (flagged) log(`OFF: Flagged ${term}`);
      return { term, flagged };
    } catch (err) {
      log(`OFF EXCEPTION for ${term}: ${err.message}`);
      return { term, flagged: false };
    }
  });

  const results = await Promise.all(promises);
  const flags = results.filter(r => r.flagged).map(r => r.term);
  if (flags.length === 0 && results.every(r => !r.flagged)) {
    log('OFF: No flags due to API issues or no matches');
  }
  return flags;
}

// Helper function to retry fetch requests
async function fetchWithRetry(url, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, { timeout: 10000 });
      if (!res.ok) {
        log(`OFF ERROR: status=${res.status}, url=${url}`);
        if (res.status === 504 && i < retries - 1) continue;
        throw new Error(`OFF failed with status ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      log(`OFF RETRY EXCEPTION: ${err.message}, url=${url}`);
      if (i === retries - 1) throw err;
      await new Promise(resolve => setTimeout(resolve, 2000 * (i + 1))); // Wait longer each try
    }
  }
}

// Get a simple explanation from Gemini API
async function getExplanation(redFlags) {
  const prompt = redFlags.length
    ? `Explain in simple, friendly terms the health concerns of these ingredients: ${redFlags.join(', ')}. Keep it short, clear, and engaging for a general audience. Use markdown for formatting (e.g., *list*, **bold**). Limit to 300 words.`
    : 'No harmful ingredients found! This product looks safe based on our checks. Want to know more about eating healthy?';
  log(`AI: Sending prompt (first 200 chars): ${prompt.slice(0, 200)}`);

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${process.env.GEMINI_API_KEY || ''}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      }),
      timeout: 15000 // Give it 15 seconds
    });
    const text = await res.text();
    if (!res.ok) {
      log(`AI ERROR: status=${res.status}, response=${text.slice(0, 500)}`);
      throw new Error(`AI failed with status ${res.status}`);
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      log(`AI: Invalid JSON: ${text.slice(0, 500)}`);
      throw new Error('AI returned invalid response');
    }
    log(`AI: Got response (first 200 chars): ${json.candidates?.[0]?.content?.parts?.[0]?.text?.slice(0, 200) || 'none'}`);
    const rawExplanation = json.candidates?.[0]?.content?.parts?.[0]?.text || 'No explanation available.';
    if (json.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
      log('AI: Response truncated due to token limit');
      return marked.parse(rawExplanation + '\n\n*Note: Explanation may be incomplete due to response limits.*');
    }
    return marked.parse(rawExplanation);
  } catch (err) {
    log(`AI EXCEPTION: ${err.message}`);
    return marked.parse('Unable to generate explanation due to API issues. Please try again later.');
  }
}

// Handle the analyze request
app.post('/analyze', upload.single('image'), async (req, res) => {
  log('Analyze: New request');
  try {
    let ingredientText = req.body.ingredients?.trim() || '';

    if (req.file) {
      log(`Analyze: Got image ${req.file.originalname}`);
      ingredientText = await doOCR(req.file.path, req.file.originalname);
      try {
        fs.unlinkSync(req.file.path); // Clean up the uploaded file
        log(`Analyze: Deleted uploaded file ${req.file.path}`);
      } catch (e) {
        log(`Analyze: Failed to delete file: ${e.message}`);
      }
    }

    if (!ingredientText) {
      log('Analyze: No ingredients provided');
      throw new Error('Please provide ingredients or an image with readable text.');
    }

    const redFlags = await checkIngredients(ingredientText);
    const explanation = await getExplanation(redFlags);

    res.render('index', {
      result: { text: ingredientText, flags: redFlags, note: explanation },
      error: null,
      errorDetails: null
    });
  } catch (err) {
    log(`Analyze ERROR: ${err.message}`);
    const dev = process.env.NODE_ENV === 'development';
    res.render('index', {
      result: null,
      error: err.message.includes('504') ? 'Analysis timed out. Some ingredients were checked locally. Try again later.' : 'Something went wrong. Ensure your image is a clear PNG, JPG, or BMP with readable text.',
      errorDetails: dev ? { message: err.message, stack: err.stack } : null
    });
  }
});

// Debug logs endpoint for development
app.get('/debug/logs', (req, res) => {
  if (process.env.NODE_ENV !== 'development') return res.status(404).send('Not available');
  try {
    const logs = fs.readFileSync(LOGFILE, 'utf8').slice(-20000); // Get last 20k chars of logs
    res.type('text').send(logs);
  } catch (e) {
    res.status(500).send('No logs: ' + e.message);
  }
});

app.listen(3000, () => log('Server started at http://localhost:3000')); // Start the server