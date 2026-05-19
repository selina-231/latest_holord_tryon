const { updateJob } = require("./jobQueue");
const { callNanoBanana } = require("./nanobanana");

// Queue state
const jobQueue = [];
let isProcessing = false;

async function processJob(
  jobId,
  photoPath,
  clothingItems,
  targetWidth,
  targetHeight
) {
  const startTime = Date.now();

  try {
    console.log(`🔧 Worker starting job ${jobId}`);
    updateJob(jobId, { status: "processing" });

    // Call your existing nanobanana function
    const resultPath = await callNanoBanana(
      photoPath,
      clothingItems,
      targetWidth,
      targetHeight,
      { fastMode: false }
    );

    const duration = Date.now() - startTime;

    updateJob(jobId, {
      status: "done",
      result: resultPath,
      duration: duration,
    });

    console.log(`✅ Job ${jobId} completed in ${duration}ms`);
    return true;
  } catch (error) {
    const duration = Date.now() - startTime;
    console.error(`❌ Job ${jobId} failed after ${duration}ms:`, error.message);

    updateJob(jobId, {
      status: "error",
      error: error.message,
    });

    return false;
  }
}

function addToQueue(
  jobId,
  photoPath,
  clothingItems,
  targetWidth,
  targetHeight
) {
  jobQueue.push({
    jobId,
    photoPath,
    clothingItems,
    targetWidth,
    targetHeight,
    addedAt: Date.now(),
  });

  console.log(`📋 Job ${jobId} added to queue (position: ${jobQueue.length})`);

  if (!isProcessing) {
    processQueue();
  }
}

async function processQueue() {
  if (isProcessing) {
    console.log("⏸️ Queue already processing, waiting...");
    return;
  }

  if (jobQueue.length === 0) {
    console.log("📭 Queue empty, idle");
    return;
  }

  isProcessing = true;
  console.log(`▶️ Starting queue processor (${jobQueue.length} jobs pending)`);

  while (jobQueue.length > 0) {
    const job = jobQueue.shift();
    const waitTime = Date.now() - job.addedAt;
    console.log(
      `🔄 Processing job ${job.jobId} (waited ${waitTime}ms, ${jobQueue.length} remaining)`
    );

    await processJob(
      job.jobId,
      job.photoPath,
      job.clothingItems,
      job.targetWidth,
      job.targetHeight
    );
  }

  isProcessing = false;
  console.log("✅ Queue processing complete, idle");
}

// Get queue stats
function getQueueStats() {
  return {
    queueLength: jobQueue.length,
    isProcessing: isProcessing,
  };
}

module.exports = {
  addToQueue,
  processQueue,
  getQueueStats,
};
