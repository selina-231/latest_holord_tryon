const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");

const API_URL = "http://localhost:5000";

// First, install required package if not already installed
// npm install axios form-data

async function testHolordAPI() {
  console.log("\n========================================");
  console.log("   HOLORD ASYNC API TEST");
  console.log("========================================\n");

  // Test 1: Health Check
  console.log("📡 Test 1: Health Check");
  try {
    const health = await axios.get(`${API_URL}/health`);
    console.log(`✅ Status: ${health.data.status}`);
    console.log(`   Architecture: ${health.data.architecture}\n`);
  } catch (error) {
    console.log(`❌ Health check failed: ${error.message}\n`);
    return;
  }

  // Create test photo if it doesn't exist
  if (!fs.existsSync("test-photo.jpg")) {
    console.log("📸 Creating test photo...");
    // Create a simple text file as fallback
    const { createCanvas } = require("canvas");
    if (require.cache["canvas"]) {
      const canvas = createCanvas(400, 600);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "lightgray";
      ctx.fillRect(0, 0, 400, 600);
      ctx.fillStyle = "black";
      ctx.font = "20px Arial";
      ctx.fillText("Test Photo", 120, 250);
      const buffer = canvas.toBuffer("image/jpeg");
      fs.writeFileSync("test-photo.jpg", buffer);
      console.log("✅ Created test-photo.jpg using canvas\n");
    } else {
      // Simple fallback - create a minimal valid JPEG
      console.log("⚠️  Using sample image data\n");
      // 1x1 pixel JPEG (valid)
      const minimalJPEG = Buffer.from(
        "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtREAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD/2Q==",
        "base64"
      );
      fs.writeFileSync("test-photo.jpg", minimalJPEG);
      console.log("✅ Created test-photo.jpg\n");
    }
  }

  // Test 2: Generate Outfit (Async)
  console.log("📸 Test 2: Generate Outfit (Async)");

  const form = new FormData();
  form.append("photo", fs.createReadStream("test-photo.jpg"));
  form.append(
    "clothingItems",
    JSON.stringify(["black_hoodie.png", "brown_shorts.png"])
  );

  const startTime = Date.now();

  try {
    const response = await axios.post(`${API_URL}/api/generate`, form, {
      headers: {
        ...form.getHeaders(),
      },
    });

    const responseTime = Date.now() - startTime;
    console.log(`✅ Response in ${responseTime}ms`);
    console.log(`   Job ID: ${response.data.jobId}`);
    console.log(`   Status: ${response.data.status}`);
    console.log(`   Message: ${response.data.message}\n`);

    const jobId = response.data.jobId;

    // Test 3: Poll for Results
    console.log("⏳ Test 3: Polling for Results");
    let status = "queued";
    let attempts = 0;
    const maxAttempts = 60; // 60 seconds max

    while (status !== "done" && status !== "error" && attempts < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      attempts++;

      try {
        const jobResponse = await axios.get(`${API_URL}/api/job/${jobId}`);
        status = jobResponse.data.status;

        let progressMsg = "";
        switch (status) {
          case "queued":
            progressMsg = `⏳ Queued... (position: ${
              jobResponse.data.queuePosition || "?"
            })`;
            break;
          case "processing":
            progressMsg = `🎨 Generating your outfit...`;
            break;
          case "done":
            progressMsg = `✅ Complete!`;
            break;
          case "error":
            progressMsg = `❌ Failed`;
            break;
          default:
            progressMsg = status;
        }

        process.stdout.write(
          `\r   [${attempts}s] ${progressMsg}                    `
        );

        if (status === "done") {
          console.log(`\n\n✅ SUCCESS!`);
          console.log(`   Result URL: ${API_URL}${jobResponse.data.result}`);
          console.log(`   Duration: ${jobResponse.data.duration}ms`);
          break;
        }

        if (status === "error") {
          console.log(`\n\n❌ Failed: ${jobResponse.data.error}`);
          break;
        }
      } catch (error) {
        console.log(`\n   ⚠️ Poll error: ${error.message}`);
      }
    }

    if (attempts >= maxAttempts && status !== "done") {
      console.log(`\n⏰ Timeout - Generation taking too long`);
    }
  } catch (error) {
    console.log(`❌ Generation request failed: ${error.message}`);
    if (error.response) {
      console.log(`   Status: ${error.response.status}`);
      console.log(`   Data:`, error.response.data);
    }
  }

  // Test 4: Queue Stats
  console.log(`\n📊 Test 4: Queue Statistics`);
  try {
    const queueStats = await axios.get(`${API_URL}/api/queue/stats`);
    console.log(`   Queue Length: ${queueStats.data.queueLength}`);
    console.log(`   Processing: ${queueStats.data.isProcessing}`);
  } catch (error) {
    console.log(`   ⚠️ Could not get queue stats: ${error.message}`);
  }

  console.log("\n✨ Test complete!");
  console.log("========================================\n");
}

// Check if required packages are installed
const requiredPackages = ["axios", "form-data"];
const missingPackages = [];

for (const pkg of requiredPackages) {
  try {
    require.resolve(pkg);
  } catch (e) {
    missingPackages.push(pkg);
  }
}

if (missingPackages.length > 0) {
  console.log(`\n⚠️ Missing required packages: ${missingPackages.join(", ")}`);
  console.log(`\nPlease install them with:\n`);
  console.log(`npm install ${missingPackages.join(" ")}\n`);
  process.exit(1);
}

// Run the test
testHolordAPI().catch(console.error);
