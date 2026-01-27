// ================================================
// AlignPose Camera Activation Script (Seated-Friendly Skeleton)
// ================================================

const videoEl = document.getElementById("apcam-video");
const startBtn = document.getElementById("apcam-start-btn");
const pauseBtn = document.getElementById("apcam-pause-btn");
const overlay = document.getElementById("apcam-overlay");
const infoEl = document.getElementById("apcam-info");
const postureScoreEl = document.getElementById("apcam-score");
const canvas = document.getElementById("apcam-canvas");
const ctx = canvas.getContext("2d");
const apcamBox = document.getElementById("apcam-box");

// ---------------------------
// Global variables
// ---------------------------
let detector;
let isPaused = false;
let frameCount = 0;
let fps = 0;
let lastTime = performance.now();
const SMOOTHING_FACTOR = 0.5;
let previousPoses = [];

// ---------------------------
// Posture Alert Settings
// ---------------------------
let postureAlertThreshold = 60; // Default alert threshold
let notificationsEnabled = true;

// ---------------------------
// Timer Settings
// ---------------------------
const DEFAULT_BREAK_MINUTES = 30; // Default time
let breakIntervalMinutes = DEFAULT_BREAK_MINUTES;
let timerInterval; // Ensure this is defined globally if not already
let sessionStart; // Initialize this for the timer to work

// ---------------------------
// Activate Camera
// ---------------------------
async function activateCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: 480, height: 360 },
    });
    videoEl.srcObject = stream;
    await videoEl.play();
    videoEl.style.transform = "scaleX(-1)"; // mirror

    startBtn.style.display = "none";
    pauseBtn.style.display = "inline-block";

    await initPoseDetection();

    // Show snapshot and settings buttons
    showControls();
  } catch (err) {
    console.error("Camera activation failed:", err);
    startBtn.textContent = "Camera Failed";
    infoEl.textContent = "Error: Camera access denied or unavailable.";
  }
}

startBtn.addEventListener("click", activateCamera);

// ---------------------------
// Pose Detection Initialization
// ---------------------------
async function initPoseDetection() {
  try {
    await tf.ready();
    await tf.setBackend("webgl");
    detector = await poseDetection.createDetector(
      poseDetection.SupportedModels.MoveNet,
      { modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING }
    );

    postureScoreEl.textContent = "Posture Tracking Active ✅";
    postureScoreEl.style.color = "#00ff88";

    requestAnimationFrame(calculateFPS);
    requestAnimationFrame(trackPoseEnhanced);
  } catch (err) {
    console.error("Pose Detection Initialization Error:", err);
    postureScoreEl.textContent = "Model failed to load. Refresh.";
    postureScoreEl.style.color = "#ff0044";
  }
}

// ---------------------------
// FPS Calculation
// ---------------------------
function calculateFPS() {
  const now = performance.now();
  frameCount++;
  if (now - lastTime >= 1000) {
    fps = frameCount;
    frameCount = 0;
    lastTime = now;
    if (videoEl.videoWidth && videoEl.videoHeight) {
      infoEl.textContent = `FPS: ${fps} | ${videoEl.videoWidth}x${videoEl.videoHeight}`;
    }
  }
  if (!isPaused) requestAnimationFrame(calculateFPS);
}

// ---------------------------
// Pause/Resume Tracking
// ---------------------------
pauseBtn.addEventListener("click", () => {
  isPaused = !isPaused;
  pauseBtn.textContent = isPaused ? "Resume Tracking" : "Pause Tracking";
  if (!isPaused) {
    requestAnimationFrame(calculateFPS);
    requestAnimationFrame(trackPoseEnhanced);
  }
});

// ---------------------------
// Smooth Keypoints to Reduce Jitter
// ---------------------------
function smoothKeypoints(currentPose, index) {
  if (!previousPoses[index]) {
    previousPoses[index] = currentPose.keypoints.map(kp => ({ ...kp }));
    return currentPose.keypoints;
  }

  return currentPose.keypoints.map((kp, i) => {
    const prev = previousPoses[index][i];
    const smoothX = prev.x + SMOOTHING_FACTOR * (kp.x - prev.x);
    const smoothY = prev.y + SMOOTHING_FACTOR * (kp.y - prev.y);
    const smoothScore = prev.score + SMOOTHING_FACTOR * (kp.score - prev.score);
    previousPoses[index][i] = { x: smoothX, y: smoothY, score: smoothScore, name: kp.name };
    return previousPoses[index][i];
  });
}

// ---------------------------
// Draw Skeleton & Posture Score
// ---------------------------
function getKeypoint(pose, name) {
  return pose.keypoints.find((kp) => kp.name === name);
}

// Sitting posture calculation
function calculateSittingPostureScore(pose) {
  const leftShoulder = getKeypoint(pose, "left_shoulder");
  const rightShoulder = getKeypoint(pose, "right_shoulder");
  const leftEar = getKeypoint(pose, "left_ear");
  const rightEar = getKeypoint(pose, "right_ear");
  const nose = getKeypoint(pose, "nose");

  if (!leftShoulder || !rightShoulder || !leftEar || !rightEar || !nose) return null;

  const shoulderWidth = Math.abs(leftShoulder.x - rightShoulder.x);
  const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
  const earMidX = (leftEar.x + rightEar.x) / 2;
  
  let totalPenalty = 0;
  
  // Head tilt
  const headTiltYDeviation = Math.abs(leftEar.y - rightEar.y);
  const headWidth = Math.abs(leftEar.x - rightEar.x);
  const tiltFactor = (headTiltYDeviation / headWidth) * 100;
  totalPenalty += Math.min(25, tiltFactor * 1.5);

  // Lateral shift
  const lateralDeviation = Math.abs(earMidX - shoulderMidX);
  const lateralFactor = lateralDeviation / shoulderWidth;
  totalPenalty += Math.min(25, lateralFactor * 100);

  // Forward head
  let forwardThrustPenalty = 0;
  const earMidY = (leftEar.y + rightEar.y) / 2;
  const noseDropVertical = nose.y - earMidY; 
  const noseEarHGap = Math.abs(nose.x - earMidX);
  const acceptableDropRatio = 0.5; 
  if (noseDropVertical > acceptableDropRatio * noseEarHGap) {
      const excessDrop = noseDropVertical - (acceptableDropRatio * noseEarHGap);
      const dropFactor = excessDrop / shoulderWidth; 
      forwardThrustPenalty += dropFactor * 150; 
  }
  
  const noseToShoulderMidX = Math.abs(nose.x - shoulderMidX); 
  const targetHeadXDeviation = shoulderWidth * 0.15; 
  if (noseToShoulderMidX > targetHeadXDeviation) {
      const excessXDeviation = noseToShoulderMidX - targetHeadXDeviation;
      const thrustFactor = excessXDeviation / shoulderWidth;
      forwardThrustPenalty += thrustFactor * 300; 
  }
  totalPenalty += Math.min(30, forwardThrustPenalty);

  // Shoulder rounding
  const shoulderTiltYDeviation = Math.abs(leftShoulder.y - rightShoulder.y);
  const maxAcceptableShoulderTilt = shoulderWidth * 0.05; 
  if (shoulderTiltYDeviation > maxAcceptableShoulderTilt) {
      const excessTilt = shoulderTiltYDeviation - maxAcceptableShoulderTilt;
      const tiltFactor = excessTilt / shoulderWidth;
      totalPenalty += Math.min(20, tiltFactor * 150);
  }

  let finalScore = 100 - totalPenalty;
  return Math.min(100, Math.max(0, finalScore));
}

// Draw skeleton, joints, and posture
function drawSkeletonAndScore(poses) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (poses.length === 0) return;

  poses.forEach((pose, index) => {
    pose.keypoints = smoothKeypoints(pose, index);

    const connections = [
      ["left_ear", "left_shoulder"],
      ["right_ear", "right_shoulder"],
      ["left_shoulder", "right_shoulder"],
      ["left_shoulder", "left_elbow"],
      ["left_elbow", "left_wrist"],
      ["right_shoulder", "right_elbow"],
      ["right_elbow", "right_wrist"]
    ];

    ctx.strokeStyle = "#00ff00";
    ctx.lineWidth = 3;
    connections.forEach(([p1Name, p2Name]) => {
      const p1 = getKeypoint(pose, p1Name);
      const p2 = getKeypoint(pose, p2Name);
      if (p1 && p2 && p1.score > 0.4 && p2.score > 0.4) {
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    });

    pose.keypoints.forEach((kp) => {
      if (kp.score > 0.4) {
        ctx.beginPath();
        ctx.arc(kp.x, kp.y, 6, 0, 2 * Math.PI);
        ctx.fillStyle = "#00ff00";
        ctx.fill();
      }
    });

    const score = calculateSittingPostureScore(pose);
    if (score !== null) {
      logPostureData(score); // ✅ Added for dashboard data logging
      postureScoreEl.textContent = `Posture Score: ${score.toFixed(1)}/100`;
      if (score > 85) {
        apcamBox.style.boxShadow = "0 0 30px 5px #00ff88";
        postureScoreEl.style.color = "#00ff88";
      } else if (score > 60) {
        apcamBox.style.boxShadow = "0 0 30px 5px #ffcc00";
        postureScoreEl.style.color = "#ffcc00";
      } else {
        apcamBox.style.boxShadow = "0 0 30px 5px #ff0044";
        postureScoreEl.style.color = "#ff0044";
      }
    } else {
      postureScoreEl.textContent = "Posture Score: --";
      postureScoreEl.style.color = "#aaaaaa";
      apcamBox.style.boxShadow = "0 0 30px rgba(255,255,255,0.2)";
    }
  });
}

// ---------------------------
// Pose Tracking Loop
// ---------------------------
async function trackPoseEnhanced() {
  if (!detector || !videoEl.srcObject || isPaused) {
    requestAnimationFrame(trackPoseEnhanced);
    return;
  }

  canvas.width = videoEl.videoWidth;
  canvas.height = videoEl.videoHeight;
  canvas.style.width = videoEl.offsetWidth + "px";
  canvas.style.height = videoEl.offsetHeight + "px";

  const poses = await detector.estimatePoses(videoEl);
  drawSkeletonAndScore(poses);

  requestAnimationFrame(trackPoseEnhanced);
}

// ==============================
// Settings & Notifications Setup
// ==============================
const settingsBtn = document.getElementById("settings-btn");
const settingsPanel = document.getElementById("apcam-settings-panel");
const thresholdInput = document.getElementById("threshold-input");
const notifyToggle = document.getElementById("notify-toggle");
const snapshotBtn = document.getElementById("snapshot-btn");

function showControls() {
  snapshotBtn.style.display = "inline-block";
  settingsBtn.style.display = "inline-block";
}

// Toggle settings panel visibility with outside click close
settingsBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const isVisible = settingsPanel.style.display === "flex";
  settingsPanel.style.display = isVisible ? "none" : "flex";
  if (!isVisible) {
    document.addEventListener("click", closeSettingsOutside);
  }
});

function closeSettingsOutside(e) {
  if (!settingsPanel.contains(e.target) && e.target !== settingsBtn) {
    settingsPanel.style.display = "none";
    document.removeEventListener("click", closeSettingsOutside);
  }
}

// Threshold input listener
thresholdInput.addEventListener("input", (e) => {
  let val = parseInt(e.target.value);
  if (!isNaN(val) && val >= 0 && val <= 100) {
    postureAlertThreshold = val;
  }
});

// Notification toggle logic — permission + enable/disable
notifyToggle.addEventListener("change", async (e) => {
  const isChecked = e.target.checked;

  if (!isChecked) {
    notificationsEnabled = false;
    console.log("Notifications disabled by user.");
    alert("Notifications turned off.");
    return;
  }

  if (!("Notification" in window)) {
    alert("This browser does not support desktop notifications.");
    e.target.checked = false;
    notificationsEnabled = false;
    return;
  }

  if (Notification.permission === "granted") {
    notificationsEnabled = true;
    new Notification("AlignPose Alerts Activated!", {
      body: "You’ll now get posture alerts when your score drops.",
      icon: "https://i.ibb.co/2yY0P4b/alignpose-icon.png"
    });
  } else if (Notification.permission === "denied") {
    alert("Notifications are blocked. Enable them from your browser settings.");
    e.target.checked = false;
    notificationsEnabled = false;
  } else {
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      notificationsEnabled = true;
      new Notification("AlignPose Alerts Activated!", {
        body: "You’ll now receive posture alerts.",
        icon: "https://i.ibb.co/2yY0P4b/alignpose-icon.png"
      });
    } else {
      alert("Notification permission was dismissed or denied.");
      e.target.checked = false;
      notificationsEnabled = false;
    }
  }
});

// Snapshot button functionality
snapshotBtn.addEventListener("click", captureSnapshot);
function captureSnapshot() {
  if (!videoEl.srcObject) return;
  const snapshotCanvas = document.createElement("canvas");
  snapshotCanvas.width = videoEl.videoWidth;
  snapshotCanvas.height = videoEl.videoHeight;
  const snapshotCtx = snapshotCanvas.getContext("2d");
  snapshotCtx.drawImage(videoEl, 0, 0, snapshotCanvas.width, snapshotCanvas.height);
  const link = document.createElement("a");
  link.href = snapshotCanvas.toDataURL("image/png");
  link.download = "alignpose_snapshot.png";
  link.click();
}

// ========================================
// Posture Notification with Smart Cooldown
// ========================================
let lastNotificationTime = 0;
let lastPostureWasBad = false;
const NOTIFICATION_COOLDOWN = 20000; // 20 seconds

function pushPostureNotification(score) {
  if (!("Notification" in window) || !notificationsEnabled) return;

  const now = Date.now();

  // Only send if cooldown passed AND posture just turned bad
  if (now - lastNotificationTime < NOTIFICATION_COOLDOWN || lastPostureWasBad) return;

  lastNotificationTime = now;
  lastPostureWasBad = true;

  if (Notification.permission === "granted") {
    new Notification("AlignPose Alert!", {
      body: `Your posture score is low: ${score.toFixed(1)}/100. Sit up straight!`,
      icon: "https://i.ibb.co/2yY0P4b/alignpose-icon.png"
    });
  } else if (Notification.permission !== "denied") {
    Notification.requestPermission();
  }
}

// Wrap skeleton draw to include posture-based notification logic
const originalDrawSkeletonAndScore = drawSkeletonAndScore;
drawSkeletonAndScore = function(poses) {
  originalDrawSkeletonAndScore(poses);

  if (poses.length === 0) return;

  const score = calculateSittingPostureScore(poses[0]);
  if (score === null) return;

  // Check posture status
  if (score < postureAlertThreshold) {
    pushPostureNotification(score);
  } else {
    // Reset only when posture improves again
    lastPostureWasBad = false;
  }
};

// ===============================
// AlignPose Health Insights Module
// ===============================

// Log posture scores every 5 seconds
let lastLogTime = 0;
const LOG_INTERVAL = 5000;

function logPostureData(score) {
  const now = Date.now();
  if (now - lastLogTime < LOG_INTERVAL) return;
  lastLogTime = now;

  const history = JSON.parse(localStorage.getItem("alignpose_history")) || [];
  history.push({ timestamp: now, score });
  if (history.length > 500) history.shift();
  localStorage.setItem("alignpose_history", JSON.stringify(history));
}

// ===============================
// Dashboard UI + Analytics
// ===============================
const dashboardBtn = document.getElementById("show-dashboard-btn");
const dashboard = document.getElementById("apcam-dashboard");
const closeDashboardBtn = document.getElementById("close-dashboard-btn");
const avgScoreEl = document.getElementById("avg-score");
const goodTimeEl = document.getElementById("good-time");
const streakEl = document.getElementById("streak");

dashboardBtn.addEventListener("click", renderDashboard);
closeDashboardBtn.addEventListener("click", () => dashboard.classList.add("hidden"));

let chartInstance = null;

function renderDashboard() {
  const history = JSON.parse(localStorage.getItem("alignpose_history")) || [];
  if (history.length === 0) {
    alert("No posture data yet! Start tracking first.");
    return;
  }

  dashboard.classList.remove("hidden");
  calculateAnalytics(history);
  drawPostureChart(history);
}

function calculateAnalytics(history) {
  const scores = history.map(d => d.score);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  avgScoreEl.textContent = avg.toFixed(1);

  // Calculate good posture % and streak
  const GOOD_THRESHOLD = 80;
  let goodCount = 0;
  let maxStreak = 0;
  let currentStreak = 0;

  scores.forEach(score => {
    if (score >= GOOD_THRESHOLD) {
      goodCount++;
      currentStreak++;
      if (currentStreak > maxStreak) maxStreak = currentStreak;
    } else {
      currentStreak = 0;
    }
  });

  const goodPercentage = (goodCount / scores.length) * 100;
  goodTimeEl.textContent = goodPercentage.toFixed(0) + "%";
  streakEl.textContent = (maxStreak * (LOG_INTERVAL / 1000)).toFixed(0) + "s";
}

function drawPostureChart(history) {
  const ctx = document.getElementById("posture-chart").getContext("2d");
  const labels = history.map(d => new Date(d.timestamp).toLocaleTimeString());
  const data = history.map(d => d.score);

  if (chartInstance) chartInstance.destroy();

  chartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: labels,
      datasets: [{
        label: "Posture Score",
        data: data,
        borderColor: "#00ff88",
        borderWidth: 2,
        fill: false,
        tension: 0.2,
        pointRadius: 0
      }]
    },
    options: {
      scales: {
        y: { beginAtZero: true, max: 100 },
        x: { display: false }
      },
      plugins: {
        legend: { display: false }
      }
    }
  });
}


// ===============================
// Personalized Ergonomic Coaching
// ===============================
const adviceBox = document.getElementById("advice-text");

// List of simple rule-based ergonomic suggestions
function getErgonomicAdvice(pose) {
  const leftShoulder = getKeypoint(pose, "left_shoulder");
  const rightShoulder = getKeypoint(pose, "right_shoulder");
  const leftEar = getKeypoint(pose, "left_ear");
  const rightEar = getKeypoint(pose, "right_ear");
  const nose = getKeypoint(pose, "nose");

  if (!leftShoulder || !rightShoulder || !leftEar || !rightEar || !nose)
    return "Make sure your full upper body is visible to the camera.";

  const shoulderDiffY = Math.abs(leftShoulder.y - rightShoulder.y);
  const earDiffY = Math.abs(leftEar.y - rightEar.y);
  const shoulderWidth = Math.abs(leftShoulder.x - rightShoulder.x);
  const headForward = Math.abs(nose.x - (leftShoulder.x + rightShoulder.x) / 2);

  // Heuristic posture detection
  if (headForward > shoulderWidth * 0.25) {
    return "Your head is leaning forward — try aligning your ears with your shoulders.";
  }
  if (shoulderDiffY > shoulderWidth * 0.1) {
    return "Your shoulders seem uneven — relax them and sit tall.";
  }
  if (earDiffY > shoulderWidth * 0.08) {
    return "Tilt detected — keep your head level to reduce neck strain.";
  }
  return "Great posture! Maintain this position for a healthy spine.";
}

// Hook this into your main drawing loop:
const oldDrawFunction = drawSkeletonAndScore;
drawSkeletonAndScore = function (poses) {
  oldDrawFunction(poses);
  if (poses.length === 0) return;

  const pose = poses[0];
  const advice = getErgonomicAdvice(pose);
  adviceBox.textContent = advice;
};

// ===============================
// AlignPose Break & Stretch Reminder System
// ===============================
const reminderText = document.getElementById("reminder-status");
let breakInterval = 30 * 60 * 1000; // 30 minutes
let reminderInterval = null;

// List of motivational wellness tips
const wellnessTips = [
  "Time for a quick stretch — roll your shoulders gently.",
  "Stand up, take a sip of water, and rest your eyes for a minute.",
  "Move your neck slowly side to side to ease stiffness.",
  "Walk around for 2 minutes to refresh your posture.",
  "Try this: clasp your hands behind your back and open your chest."
];

// Function to start or reset the break timer
function startBreakTimer() {
  const intervalInput = document.getElementById('break-interval');
  
  // Read the value from the input, default to 30 if invalid
  breakIntervalMinutes = parseInt(intervalInput.value) || DEFAULT_BREAK_MINUTES;

  // Clear any existing interval
  if (timerInterval) {
    clearInterval(timerInterval);
  }
  
  sessionStart = Date.now(); // Start the timer from now

  // Start the new interval
  timerInterval = setInterval(() => {
    const elapsed = Date.now() - sessionStart;
    const totalDuration = breakIntervalMinutes * 60000; // minutes to ms
    const remaining = totalDuration - elapsed;
    const reminderText = document.getElementById('reminder-status');

    if (remaining <= 0) {
      triggerBreakReminder();
      sessionStart = Date.now(); // reset timer
    } else {
      const mins = Math.floor(remaining / 60000);
      const secs = Math.floor((remaining % 60000) / 1000);
      reminderText.textContent = `Next break in: ${mins}m ${secs}s`;
    }
  }, 1000);
  
  // Update the display immediately
  const reminderText = document.getElementById('reminder-status');
  reminderText.textContent = `Next break in: ${breakIntervalMinutes}m 00s`;
}

// Call this once on load to start the default timer
document.addEventListener('DOMContentLoaded', startBreakTimer);

// Trigger the reminder (notification + voice)
function triggerBreakReminder() {
  const randomTip = wellnessTips[Math.floor(Math.random() * wellnessTips.length)];
  reminderText.textContent = "Time for a break! 🧘‍♀️";

  // Browser Notification
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("AlignPose Break Time!", {
      body: randomTip,
      icon: "https://i.ibb.co/2yY0P4b/alignpose-icon.png"
    });
  }

  // Voice Feedback
  if ("speechSynthesis" in window) {
    const utterance = new SpeechSynthesisUtterance(randomTip);
    utterance.rate = 1.05;
    utterance.pitch = 1.1;
    speechSynthesis.speak(utterance);
  }

  // Flash visual indicator (optional)
  reminderText.style.color = "#00ff88";
  reminderText.style.fontWeight = "bold";
  setTimeout(() => {
    reminderText.style.color = "#e0e0e0";
    reminderText.style.fontWeight = "normal";
  }, 5000);
}

// Start the timer automatically when camera activates
startBtn.addEventListener("click", () => {
  if (Notification.permission !== "granted") {
    Notification.requestPermission();
  }
  startBreakTimer();
});


// ===============================
// Data Export Feature (Export CSV)
// ===============================
function exportScoreData() {
    // Retrieve data from localStorage, where logPostureData stores it
    const history = JSON.parse(localStorage.getItem("alignpose_history")) || [];

    if (history.length === 0) {
        alert("No posture data recorded yet! Start tracking first.");
        return;
    }

    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Timestamp (Local Time),Posture Score\r\n"; // Header row

    history.forEach(item => {
        // item structure is { timestamp: number, score: number }
        const date = new Date(item.timestamp).toLocaleString();
        csvContent += `${date},${item.score.toFixed(1)}\r\n`;
    });

    // Create a temporary link element to trigger the download
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    
    // Name the file dynamically
    const now = new Date().toISOString().slice(0, 10);
    link.setAttribute("download", `AlignPose_Data_${now}.csv`);
    
    // Trigger download
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    alert(`Posture data (${history.length} entries) exported successfully!`);
}

// Attach the export function to the new button after DOM content is loaded
document.addEventListener('DOMContentLoaded', () => {
    // Existing listeners...

    const exportBtn = document.getElementById('export-csv-btn');
    if (exportBtn) {
        exportBtn.addEventListener('click', exportScoreData);
    }
});