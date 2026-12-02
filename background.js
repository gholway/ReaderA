chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error(error));

chrome.runtime.onInstalled.addListener(() => {
  console.log("ReaderA extension installed successfully.");
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "crop_viewport" && request.rect) {
    const windowId = sender.tab?.windowId;
    chrome.tabs.captureVisibleTab(
      windowId,
      { format: "png" },
      async (dataUrl) => {
        if (chrome.runtime.lastError || !dataUrl) {
          sendResponse({ success: false });
          return;
        }
        try {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          const bitmap = await createImageBitmap(blob);
          const { x, y, width, height } = request.rect;
          const sx = Math.max(0, Math.round(x));
          const sy = Math.max(0, Math.round(y));
          const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(width)));
          const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(height)));

          const canvas = new OffscreenCanvas(sw, sh);
          const ctx = canvas.getContext("2d");
          ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
          bitmap.close();

          const croppedBlob = await canvas.convertToBlob({ type: "image/png" });
          const reader = new FileReader();
          reader.onloadend = () => sendResponse({ success: true, image: reader.result });
          reader.readAsDataURL(croppedBlob);
        } catch (_) {
          sendResponse({ success: false });
        }
      }
    );
    return true;
  }
});
