const express = require("express");
const multer = require("multer");
const path = require("path");
const { v4: uuidv4 } = require("uuid");
const fs = require("fs");

const { callNanoBanana } = require("../services/nanobanana");
const { uploadToCDN } = require("../services/cdnUploader");
const { generateQRCode } = require("../services/qrCodeGenerator");

const router = express.Router();

// Job storage
const jobs = {};
const jobQueue = [];
let isProcessing = false;

// Multer setup
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, "../uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  },
});

const upload = multer({ storage });

// Process job in background
async function processJob(jobId, photoPath, clothingItems, outfitType) {
  const startTime = Date.now();

  try {
    console.log(`🤖 AI started for job ${jobId}`);
    jobs[jobId].status = "processing";
    jobs[jobId].progress = "AI is generating your outfit...";

    const aiImagePath = await callNanoBanana(photoPath, clothingItems, null, null, outfitType);

    jobs[jobId].progress = "Uploading to CDN...";
    const cdnUrl = await uploadToCDN(aiImagePath);

    jobs[jobId].progress = "Generating QR code...";
    const qrCode = await generateQRCode(cdnUrl);

    jobs[jobId] = {
      status: "completed",
      resultImageUrl: cdnUrl,
      qrCode: qrCode,
      duration: Date.now() - startTime,
      completedAt: new Date().toISOString(),
    };

    console.log(`🎉 Job ${jobId} completed in ${Date.now() - startTime}ms`);
  } catch (error) {
    console.error(`❌ Job ${jobId} failed:`, error.message);
    jobs[jobId] = {
      status: "failed",
      error: error.message,
      failedAt: new Date().toISOString(),
    };
  } finally {
    isProcessing = false;
    processQueue();
  }
}

// Queue processor
async function processQueue() {
  if (isProcessing) return;
  if (jobQueue.length === 0) return;

  isProcessing = true;
  const nextJob = jobQueue.shift();
  await processJob(nextJob.jobId, nextJob.photoPath, nextJob.clothingItems, nextJob.outfitType);
}

// ============================================
// ROUTE 1: Generate (POST)
// ============================================
router.post("/", upload.single("photo"), async (req, res) => {
  const requestStart = Date.now();

  try {
    console.log("\n📸 ===== NEW REQUEST =====");

    if (!req.file) {
      return res.status(400).json({ error: "No photo uploaded" });
    }

    // Parse clothing items
    let clothingItems = [];

    if (req.body.clothing_0) clothingItems.push(req.body.clothing_0);
    if (req.body.clothing_1) clothingItems.push(req.body.clothing_1);
    if (req.body.clothing) clothingItems.push(req.body.clothing);

    if (req.body.clothingItems) {
      try {
        const parsed = JSON.parse(req.body.clothingItems);
        if (Array.isArray(parsed)) {
          clothingItems.push(...parsed);
        }
      } catch (e) {}
    }

    if (clothingItems.length === 0) {
      return res.status(400).json({ error: "No clothing selected" });
    }

    const jobId = uuidv4();

    jobs[jobId] = {
      status: "queued",
      createdAt: new Date().toISOString(),
    };

    const outfitType = req.body.outfitType || "top";
    jobQueue.push({ jobId, photoPath: req.file.path, clothingItems, outfitType });

    if (!isProcessing) processQueue();

    res.json({
      success: true,
      jobId: jobId,
      status: "queued",
      message: "Your outfit is being generated",
      responseTime: `${Date.now() - requestStart}ms`,
    });
  } catch (error) {
    console.error("❌ Error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================
// ROUTE 2: Check Status (GET) - THIS IS WHAT YOU NEED
// ============================================
router.get("/status/:jobId", (req, res) => {
  const job = jobs[req.params.jobId];

  if (!job) {
    return res.status(404).json({
      success: false,
      error: "Job not found",
    });
  }

  const response = {
    success: true,
    jobId: req.params.jobId,
    status: job.status,
    createdAt: job.createdAt,
  };

  if (job.progress) response.progress = job.progress;
  if (job.status === "completed") {
    response.resultImageUrl = job.resultImageUrl;
    response.qrCode = job.qrCode;
    response.duration = job.duration;
  }
  if (job.status === "failed") response.error = job.error;

  res.json(response);
});

// ============================================
// ROUTE 3: Queue Stats (GET)
// ============================================
router.get("/queue/stats", (req, res) => {
  res.json({
    queueLength: jobQueue.length,
    isProcessing: isProcessing,
    totalJobs: Object.keys(jobs).length,
  });
});
router.get("/test", (req, res) => {
  res.json({ message: "Route is working!", timestamp: Date.now() });
});
module.exports = router;

