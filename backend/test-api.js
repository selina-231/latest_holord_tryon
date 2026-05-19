const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");

const API_URL = "http://localhost:5000";

async function testAsyncGeneration() {
  console.log("\n🧪 TESTING ASYNC JOB QUEUE\n");

  // 1. Upload photo and clothing
  const formData = new FormData();
  formData.append(
    "photo",
    fs.createReadStream(path.join(__dirname, "test-photo.jpg"))
  );
  formData.append(
    "clothingItems",
    JSON.stringify(["black_hoodie.png", "brown_shorts.png"])
  );

  console.log("📤 Sending generation request...");
  const startTime = Date.now();

  const generateResponse = await axios.post(
    `${API_URL}/api/generate`,
    formData,
    {
      headers: formData.getHeaders(),
    }
  );

  const responseTime = Date.now() - startTime;
  console.log(`✅ Response received in ${responseTime}ms`);
  console.log(`📝 Job ID: ${generateResponse.data.jobId}`);
  console.log(`📊 Status: ${generateResponse.data.status}`);

  const jobId = generateResponse.data.jobId;

  // 2. Poll for results
  console.log("\n⏳ Polling for results...");
  let status = "queued";
  let attempts = 0;
  const maxAttempts = 60; // 60 seconds max

  while (status !== "done" && status !== "error" && attempts < maxAttempts) {
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const statusResponse = await axios.get(`${API_URL}/api/job/${jobId}`);
    status = statusResponse.data.status;

    process.stdout.write(`\r   Status: ${status} (${attempts + 1}s)`);
    attempts++;
  }

  console.log("\n");

  if (status === "done") {
    const finalResponse = await axios.get(`${API_URL}/api/job/${jobId}`);
    console.log("✅ Generation complete!");
    console.log(`🖼️ Result URL: ${API_URL}${finalResponse.data.result}`);
    console.log(`⏱️ Total time: ${finalResponse.data.duration}ms`);
  } else if (status === "error") {
    const errorResponse = await axios.get(`${API_URL}/api/job/${jobId}`);
    console.log("❌ Generation failed:", errorResponse.data.error);
  } else {
    console.log("⏰ Timeout - generation taking too long");
  }
}

// Run test
testAsyncGeneration().catch(console.error);
