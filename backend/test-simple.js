const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");

const API_URL = "http://localhost:5000";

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

  // Create a simple valid test image (1x1 pixel JPEG)
  if (!fs.existsSync("test-photo.jpg")) {
    console.log("📸 Creating test photo...");
    // This is a minimal valid 1x1 JPEG image
    const minimalJPEG = Buffer.from(
      "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtREAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD/2Q==",
      "base64"
    );
    fs.writeFileSync("test-photo.jpg", minimalJPEG);
    console.log("✅ Created test-photo.jpg (1x1 pixel)\n");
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
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });

    const responseTime = Date.now() - startTime;
    console.log(`✅ Response in ${responseTime}ms`);
    console.log(`   Job ID: ${response.data.jobId}`);
    console.log(`   Status: ${response.data.status}`);
    console.log(`   Message: ${response.data.message}`);
    console.log(`   Poll URL: ${API_URL}${response.data.pollUrl}\n`);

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
            progressMsg = `⏳ Queued... ${
              jobResponse.data.queuePosition
                ? `(position: ${jobResponse.data.queuePosition})`
                : ""
            }`;
            break;
          case "processing":
            progressMsg = `🎨 Generating your outfit... (${attempts}s)`;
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

        process.stdout.write(`\r   ${progressMsg.padEnd(60)}`);

        if (status === "done") {
          console.log(`\n\n✅ SUCCESS! 🎉`);
          console.log(`   Result URL: ${API_URL}${jobResponse.data.result}`);
          console.log(`   Duration: ${jobResponse.data.duration}ms`);

          // Test if image exists
          try {
            const imageCheck = await axios.head(
              `${API_URL}${jobResponse.data.result}`
            );
            if (imageCheck.status === 200) {
              console.log(`   ✅ Image is accessible`);
            }
          } catch (err) {
            console.log(`   ⚠️ Could not verify image`);
          }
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
      console.log(
        `\n⏰ Timeout - Generation taking too long (${maxAttempts}s)`
      );
      console.log(`   Last status: ${status}`);
    }
  } catch (error) {
    console.log(`❌ Generation request failed: ${error.message}`);
    if (error.response) {
      console.log(`   Status: ${error.response.status}`);
      console.log(`   Data:`, JSON.stringify(error.response.data, null, 2));
    } else if (error.request) {
      console.log(`   No response received from server`);
      console.log(`   Make sure the server is running on ${API_URL}`);
    }
  }

  // Test 4: Queue Stats
  console.log(`\n📊 Test 4: Queue Statistics`);
  try {
    const queueStats = await axios.get(`${API_URL}/api/queue/stats`);
    console.log(`   Queue Length: ${queueStats.data.queueLength}`);
    console.log(
      `   Processing: ${queueStats.data.isProcessing ? "Yes" : "No"}`
    );
    if (queueStats.data.queueLength > 0) {
      console.log(`   ⚠️ There are pending jobs in the queue`);
    } else {
      console.log(`   ✅ Queue is empty`);
    }
  } catch (error) {
    console.log(`   ⚠️ Could not get queue stats: ${error.message}`);
  }

  console.log("\n✨ Test complete!");
  console.log("========================================\n");
}

// Run the test
testHolordAPI().catch(console.error);
