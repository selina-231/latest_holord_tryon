require("dotenv").config({ path: require("path").join(__dirname, "../.env") });

const fs = require("fs");
const path = require("path");
const { GoogleGenAI } = require("@google/genai");
const sharp = require("sharp");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// ─── Face verification ────────────────────────────────────────────────────────
// Crops the top 42% of an image (where the face is) and asks Gemini Flash
// (text-only, fast & cheap) whether it shows the same person as the reference.
async function verifyFaceMatch(referenceFaceCropBase64, generatedImageBuffer) {
  try {
    const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

    // Crop the face region from the generated output (top 30%)
    const genMeta = await sharp(generatedImageBuffer).metadata();
    const faceH = Math.round(genMeta.height * 0.30);
    const outputFaceBuf = await sharp(generatedImageBuffer)
      .extract({ left: 0, top: 0, width: genMeta.width, height: faceH })
      .resize(512, 512, { fit: "inside" })
      .jpeg({ quality: 88 })
      .toBuffer();

    // Crop the bottom 15% to check feet visibility
    const feetH = Math.round(genMeta.height * 0.15);
    const feetBuf = await sharp(generatedImageBuffer)
      .extract({ left: 0, top: genMeta.height - feetH, width: genMeta.width, height: feetH })
      .jpeg({ quality: 80 })
      .toBuffer();

    const verifyResponse = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `You are a quality-control verifier for fashion try-on images. Answer THREE questions.

Image 1: reference face crop from the customer's original photo.
Image 2: face crop from the AI-generated try-on output.
Image 3: bottom strip of the AI-generated try-on output (should show feet/shoes).

Q1 — FACE: Do Image 1 and Image 2 show the SAME person's face? (same nose, eyes, mouth, jawline, skin tone)
Q2 — FEET VISIBLE: In Image 3, are both feet or shoes at least partially visible and NOT cropped off?
Q3 — FEET COMPLETE: In Image 3, are the shoe soles / bottom of the feet fully visible (not cut at the very edge)?

Respond in EXACTLY this format (one word each):
FACE: YES or NO
FEET_VISIBLE: YES or NO
FEET_COMPLETE: YES or NO`,
            },
            { inlineData: { mimeType: "image/jpeg", data: referenceFaceCropBase64 } },
            { inlineData: { mimeType: "image/jpeg", data: outputFaceBuf.toString("base64") } },
            { inlineData: { mimeType: "image/jpeg", data: feetBuf.toString("base64") } },
          ],
        },
      ],
    });

    const rawText = verifyResponse?.candidates?.[0]?.content?.parts
      ?.filter((p) => p.text)
      ?.map((p) => p.text.trim().toUpperCase())
      ?.join("\n") || "";

    const faceOk = /FACE:\s*YES/.test(rawText);
    const feetVisible = /FEET_VISIBLE:\s*YES/.test(rawText);
    const feetComplete = /FEET_COMPLETE:\s*YES/.test(rawText);

    const passed = faceOk && feetVisible && feetComplete;
    console.log(`🔍 QC check → face:${faceOk ? "✅" : "❌"}  feet_visible:${feetVisible ? "✅" : "❌"}  feet_complete:${feetComplete ? "✅" : "❌"}  → ${passed ? "PASS" : "RETRY"}`);
    return passed;
  } catch (err) {
    console.warn(`⚠️ Verification error (skipping): ${err.message}`);
    return true;
  }
}

async function callNanoBanana(
  photoPath,
  clothingItems,
  targetWidth = null,
  targetHeight = null,
  outfitType = "top"
) {
  try {
    console.log("🔧 Starting Gemini with:", {
      photoPath,
      clothingItems,
      itemCount: clothingItems.length,
      outfitType,
    });

    if (!GEMINI_API_KEY) {
      throw new Error("❌ GEMINI_API_KEY missing from .env");
    }

    // Get original image dimensions
    const originalImage = sharp(photoPath);
    const metadata = await originalImage.metadata();

    console.log(`📐 Original image size: ${metadata.width}x${metadata.height}`);

    // Max dimension sent to Gemini as INPUT — smaller = faster, lower token cost
    const MAX_AI_INPUT = 1024;

    // Output canvas = original photo dimensions (Gemini output will be upscaled to match)
    let finalWidth = targetWidth || metadata.width;
    let finalHeight = targetHeight || metadata.height;
    console.log(`🎯 Output canvas: ${finalWidth}x${finalHeight}`);

    // READ + RESIZE USER PHOTO (convert to JPEG for smaller payload)
    const userPhotoBuffer = await sharp(photoPath)
      .resize(MAX_AI_INPUT, MAX_AI_INPUT, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    const userPhotoBase64 = userPhotoBuffer.toString("base64");
    console.log(`📦 User photo compressed: ${Math.round(userPhotoBuffer.length / 1024)}KB`);

    // CROP FACE REGION — top 42% of photo, centred horizontally (captures head+shoulders)
    // Sending a dedicated face close-up forces Gemini to preserve features precisely
    const faceCropHeight = Math.round(metadata.height * 0.42);
    const faceCropBuffer = await sharp(photoPath)
      .extract({ left: 0, top: 0, width: metadata.width, height: faceCropHeight })
      .resize(512, 512, { fit: "inside", withoutEnlargement: false })
      .jpeg({ quality: 92 })
      .toBuffer();
    const faceCropBase64 = faceCropBuffer.toString("base64");
    console.log(`🙂 Face crop: ${Math.round(faceCropBuffer.length / 1024)}KB`);

    // READ + RESIZE ALL CLOTHING IMAGES in parallel
    const clothingPaths = clothingItems.map((clothingFile) => {
      let p = path.join(__dirname, "../../frontend/clothing", clothingFile);
      if (!fs.existsSync(p)) p = path.join(__dirname, "../clothing", clothingFile);
      if (!fs.existsSync(p)) throw new Error(`❌ Clothing file not found: ${clothingFile}`);
      return p;
    });

    const clothingBuffers = await Promise.all(
      clothingPaths.map(async (p) => {
        // Trim white/light background so the garment fills the frame, then place on
        // a neutral grey background so a dark garment can't be confused with white.
        try {
          return await sharp(p)
            .trim({ background: "#ffffff", threshold: 40 })
            .flatten({ background: "#c0c0c0" })
            .resize(MAX_AI_INPUT, MAX_AI_INPUT, { fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 92 })
            .toBuffer();
        } catch {
          return await sharp(p)
            .flatten({ background: "#c0c0c0" })
            .resize(MAX_AI_INPUT, MAX_AI_INPUT, { fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 92 })
            .toBuffer();
        }
      })
    );

    const clothingParts = clothingBuffers.map((buf, i) => {
      console.log(`📸 Clothing ${i + 1} compressed: ${Math.round(buf.length / 1024)}KB`);
      return {
        inlineData: {
          mimeType: "image/jpeg",
          data: buf.toString("base64"),
        },
      };
    });

    // Keep the original canvas size so the person stays large and fills the frame.
    // Only bump height to 1.85x if the input is nearly square or landscape — a portrait photo
    // is already tall enough for a standing figure.
    let outputWidth = finalWidth;
    let outputHeight = finalHeight;
    if (outputHeight < outputWidth * 1.5) {
      outputHeight = Math.round(outputWidth * 1.85);
      console.log(`📐 Adjusted to portrait ${outputWidth}x${outputHeight} (was too square)`);
    } else {
      console.log(`📐 Keeping original canvas ${outputWidth}x${outputHeight}`);
    }

    // Build the prompt — context-aware bottom handling + face identity lock
    // Parse human-readable labels from filenames, e.g. "black_hoodie.png" → "Black Hoodie"
    const toLabel = (filename) =>
      filename.replace(/\.[^.]+$/, "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const topLabel    = toLabel(clothingItems[0] || "top");
    const bottomLabel = clothingItems[1] ? toLabel(clothingItems[1]) : null;

    // Extract explicit color keyword from label for use in prompt
    const COLORS = ["black","white","brown","blue","red","green","navy","grey","gray","maroon","beige","khaki","orange","yellow","purple","pink","cream","olive"];
    const extractColor = (label) => COLORS.find(c => label.toLowerCase().includes(c)) || null;
    const topColor    = extractColor(topLabel);
    const bottomColor = bottomLabel ? extractColor(bottomLabel) : null;

    const buildPrompt = (itemCount) => {
      const isTopOnly = itemCount === 1 && outfitType === "top";
      const isFullOutfit = outfitType === "full";
      const isTopAndBottom = outfitType === "top_bottom" || itemCount > 1;

      // What to change on the clothing
      let clothingInstruction;
      if (isFullOutfit) {
        clothingInstruction = `FULL OUTFIT REPLACEMENT: Image 2 is a complete outfit (jacket + trousers). Replace EVERYTHING the person is wearing with this complete outfit — top, bottom, and shoes if shown.`;
      } else if (isTopAndBottom) {
        const topColorNote    = topColor    ? ` The top MUST be ${topColor.toUpperCase()} colored — not white, not any other color.` : "";
        const bottomColorNote = bottomColor ? ` The bottom MUST be ${bottomColor.toUpperCase()} colored — not the person's original pants color, not any other color.` : "";
        clothingInstruction = `TOP + BOTTOM REPLACEMENT — you MUST apply BOTH items:
- Image 2 is the TOP GARMENT: "${topLabel}".${topColor ? ` This is a ${topColor} colored top.` : ""} Replace the person's entire upper body clothing with EXACTLY this item.${topColorNote}
- Image 3 is the BOTTOM GARMENT: "${bottomLabel}".${bottomColor ? ` This is a ${bottomColor} colored bottom garment.` : ""} Replace the person's ENTIRE lower body — waist to ankles — with EXACTLY this item.${bottomColorNote}
- ⚠️ BOTH ITEMS MUST CHANGE. Do NOT keep any original clothing.
- Do NOT keep the person's original bottom garment even if it looks similar. The bottom in the output MUST visually differ from the original and match Image 3 in color and style.
- Both items must be fully visible on the finished figure.
- COLOR IS NON-NEGOTIABLE: reproduce the exact color of each garment as shown in the reference images.`;
      } else {
        // Top only — the critical case
        clothingInstruction = `TOP-ONLY REPLACEMENT:
- Replace ONLY the person's top garment (shirt, jacket, hoodie, etc.) with the clothing shown in Image 2.
- BOTTOM RULE — follow exactly one of these:
  A) If the last image (full body reference) shows legs: KEEP the person's ORIGINAL trousers/pants/shoes EXACTLY as they appear. Do NOT change the bottom at all.
  B) If the last image is cropped and legs are NOT visible: reconstruct the lower body with simple, neutral-coloured trousers (dark navy, grey, or black) that complement the new top.
- Only the top garment changes — nothing else.`;
      }

      const imageLabels = (() => {
        if (isFullOutfit) {
          return `- Image 2 (FULL OUTFIT — ${topLabel}): The complete outfit to wear. Replace everything.`;
        } else if (isTopAndBottom) {
          return `- Image 2 (TOP GARMENT — "${topLabel}"): Apply this exact item, with its exact color, to the person's upper body.\n- Image 3 (BOTTOM GARMENT — "${bottomLabel}"): Apply this exact item, with its exact color, to the person's lower body.`;
        } else {
          return `- Image 2 (TOP GARMENT — "${topLabel}"): The new top/shirt/jacket/hoodie to apply, with its exact color.`;
        }
      })();

      return `You are a professional virtual try-on AI. Produce a single photorealistic FULL-BODY image of the person with the specified clothing change.

IMAGES PROVIDED (in order):
- Image 1 (FACE REFERENCE): A close-up crop of the person's face and head. THIS IS YOUR PRIMARY FACE REFERENCE.
${imageLabels}
- Last image (FULL BODY REFERENCE): The person's complete photo showing body, pose, and proportions.

⚠️⚠️⚠️ ABSOLUTE NON-NEGOTIABLE RULE — DO NOT PROCEED WITHOUT READING THIS ⚠️⚠️⚠️
THE OUTPUT CANVAS IS ${outputWidth}×${outputHeight} PIXELS — TALL ENOUGH FOR THE FULL BODY.
THE PERSON MUST OCCUPY THE FULL HEIGHT WITH SMALL MARGINS TOP AND BOTTOM.
BOTH FEET AND SHOES MUST BE 100% VISIBLE AT THE VERY BOTTOM — NOT CROPPED, NOT CUT, NOT HIDDEN.
IF THE FULL BODY DOES NOT FIT, SCALE THE PERSON DOWN — NEVER CROP THE FEET.
FEET MISSING = IMMEDIATE FAILURE. THIS OVERRIDES EVERYTHING ELSE.

=== FACE IDENTITY LOCK — SUPREME PRIORITY ===
The customer's face MUST be reproduced with photographic exactness. This is the single most important requirement.

USE Image 1 (the face close-up) as your definitive face template:
- Reproduce EVERY detail with 100% fidelity: nose shape and size, nostril width, lip shape and thickness, mouth width, eye shape, eye size, iris color, eyelid fold, eyebrow shape and thickness, ear shape, jawline, chin shape, cheekbone prominence, forehead height, hairline, hair color and texture, facial hair if present, skin tone, any marks or asymmetries.
- The face in the output must be INDISTINGUISHABLE from Image 1 when compared side by side.
- Do NOT smooth, idealise, symmetrise, beautify, or alter the face in any way.
- Do NOT substitute a generic face. Do NOT blend or average features.
- If there is any conflict between Image 1 and the last image for facial features, Image 1 ALWAYS takes priority.
- Wrong face = failed output.

=== CLOTHING CHANGE ===
${clothingInstruction}

=== OUTFIT — EXACT REPRODUCTION ===
- Reproduce the clothing item(s) exact color, shade, pattern, print, logo, graphic, and texture as shown. Do NOT alter any aspect.
- Apply natural fabric draping, creases, folds, and shadows conforming to the person's body shape.
- Scale the outfit proportionally to the person's body.

=== FULL BODY FRAMING — MANDATORY ===
- The output image is ${outputWidth}×${outputHeight} px. The person MUST fill this canvas from top to bottom.
- Head should be near the TOP edge (small margin ~3%). Feet/shoe soles should be near the BOTTOM edge (small margin ~3%).
- Do NOT zoom out or shrink the person to create empty space. The person should be as LARGE as possible while still showing the complete body.
- Show EVERY body part in one continuous view: top of head → hair → face → neck → shoulders → arms → hands → torso → waist → hips → thighs → knees → calves → ankles → FEET → SHOE SOLES.
- If the input photo is a half-body or bust shot, reconstruct the legs, feet, and shoes naturally below the visible torso — keeping the person large.
- Never crop or hide any body part. Feet and shoe soles are mandatory.

=== LIGHTING & REALISM ===
- Match skin tone exactly from Image 1. Apply consistent natural lighting across face, neck, and clothing.
- The result must look like a real full-body fashion photograph — not an avatar or illustration.

=== BACKGROUND ===
Clean, neutral studio background (light grey or white). Person standing upright, facing forward.

FINAL CHECK BEFORE OUTPUTTING:
(1) Does the face match Image 1 exactly — every feature, skin tone, asymmetry? If NO → redraw.
(2) Are BOTH FEET AND SHOE SOLES completely visible at the bottom with a small margin below them? If NO → scale the person down and redraw.
(3) Is there clear empty space (margin) both above the head AND below the feet? If NO → redraw.
        (4) ${isTopAndBottom ? `Has the BOTTOM GARMENT been replaced with ${bottomColor ? `${bottomColor.toUpperCase()} ` : ""}pants/trousers from Image 3 ("${bottomLabel}")? The person must NOT be wearing their original bottom clothing. If the bottom looks unchanged or the wrong color → redraw with the correct ${bottomColor || "correct"}-colored bottom garment.` : `Are all clothing changes correctly applied?`}
All checks must pass.

Output dimensions: ${outputWidth}x${outputHeight} pixels. No text or watermarks.`;
    };

    // Build the parts array
    // Order: prompt → face crop (Image 1) → clothing items → full person photo (last)
    // Sending the face crop first gives Gemini a dedicated close-up it cannot ignore
    const parts = [
      { text: buildPrompt(clothingItems.length) },
      {
        inlineData: {
          mimeType: "image/jpeg",
          data: faceCropBase64,
        },
      },
      ...clothingParts,
      {
        inlineData: {
          mimeType: "image/jpeg",
          data: userPhotoBase64,
        },
      },
    ];

    console.log(
      `📤 Sending request with ${clothingItems.length} clothing item(s)`
    );
    console.log(`📏 Output canvas: ${outputWidth}x${outputHeight}`);

    const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

    const MAX_ATTEMPTS = 3;
    let bestBuffer = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      console.log(`🎨 Generation attempt ${attempt}/${MAX_ATTEMPTS}...`);

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-image",
        contents: [{ role: "user", parts: parts }],
      });

      console.log(`✅ Gemini response received (attempt ${attempt})`);

      const responseParts = response?.candidates?.[0]?.content?.parts || [];
      let imageBuffer = null;

      for (const part of responseParts) {
        if (part.inlineData) {
          imageBuffer = Buffer.from(part.inlineData.data, "base64");
          break;
        }
      }

      if (!imageBuffer) {
        const textResponse = responseParts.filter((p) => p.text).map((p) => p.text).join(" ");
        console.log("📝 Text response:", textResponse);
        if (attempt === MAX_ATTEMPTS) throw new Error("Gemini returned no image after all attempts");
        continue;
      }

      // ── Face verification ──────────────────────────────────────────────────
      const faceMatched = await verifyFaceMatch(faceCropBase64, imageBuffer);

      if (faceMatched || attempt === MAX_ATTEMPTS) {
        if (!faceMatched) console.warn(`⚠️ Face mismatch persists after ${MAX_ATTEMPTS} attempts — delivering best result`);
        bestBuffer = imageBuffer;
        break;
      }

      console.log(`🔄 Face mismatch on attempt ${attempt} — retrying generation...`);
    }

    // ── Resize to target canvas ────────────────────────────────────────────
    const generatedMetadata = await sharp(bestBuffer).metadata();
    console.log(`📐 Generated image size: ${generatedMetadata.width}x${generatedMetadata.height}`);

    let finalBuffer;
    if (generatedMetadata.width !== outputWidth || generatedMetadata.height !== outputHeight) {
      console.log(`🔼 Upscaling from ${generatedMetadata.width}x${generatedMetadata.height} → ${outputWidth}x${outputHeight}`);
      finalBuffer = await sharp(bestBuffer)
        .resize(outputWidth, outputHeight, {
          fit: "cover",
          kernel: "lanczos3",
          position: "centre",
        })
        .toBuffer();
    } else {
      finalBuffer = bestBuffer;
    }

    const outputPath = path.join(__dirname, "../uploads/gemini_result_" + Date.now() + ".png");
    fs.writeFileSync(outputPath, finalBuffer);
    console.log(`💾 Image saved at ${outputWidth}x${outputHeight}:`, outputPath);
    return outputPath;
  } catch (error) {
    console.error("❌ Gemini Error:", error.message);
    console.error(error.stack);
    throw error;
  }
}

module.exports = { callNanoBanana };
