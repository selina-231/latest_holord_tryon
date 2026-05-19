const { v4: uuidv4 } = require("uuid");

// In-memory job store
const jobs = new Map();

function createJob(data) {
  const jobId = uuidv4();
  const createdAt = new Date().toISOString();

  jobs.set(jobId, {
    id: jobId,
    status: "queued", // queued → processing → done/error
    result: null,
    error: null,
    data: data,
    createdAt: createdAt,
    updatedAt: createdAt,
  });

  console.log(`📝 Job created: ${jobId} (queued)`);
  return jobId;
}

function getJob(jobId) {
  return jobs.get(jobId);
}

function updateJob(jobId, update) {
  const job = jobs.get(jobId);
  if (!job) {
    console.warn(`⚠️ Job ${jobId} not found`);
    return null;
  }

  const updatedJob = {
    ...job,
    ...update,
    updatedAt: new Date().toISOString(),
  };

  jobs.set(jobId, updatedJob);
  console.log(
    `🔄 Job ${jobId} updated: ${job.status} → ${update.status || job.status}`
  );

  return updatedJob;
}

function deleteJob(jobId) {
  const deleted = jobs.delete(jobId);
  if (deleted) {
    console.log(`🗑️ Job ${jobId} deleted`);
  }
  return deleted;
}

// Auto-cleanup old jobs every hour
setInterval(() => {
  const now = new Date();
  let deleted = 0;

  for (const [id, job] of jobs.entries()) {
    const ageHours = (now - new Date(job.createdAt)) / (1000 * 60 * 60);
    if (ageHours > 24 && (job.status === "done" || job.status === "error")) {
      jobs.delete(id);
      deleted++;
    }
  }

  if (deleted > 0) {
    console.log(`🧹 Cleaned up ${deleted} old jobs`);
  }
}, 60 * 60 * 1000);

module.exports = {
  createJob,
  getJob,
  updateJob,
  deleteJob,
};
