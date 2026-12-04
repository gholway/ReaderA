// content.js
let isSelecting = false;
let overlayDiv = null;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "start_selection") {
    enableElementPicker(sendResponse);
    return true; // Keep message channel open for async response
  }
});

function clearElementHighlight(el) {
  if (!el || el === overlayDiv) return;
  el.style.outline = "";
  el.style.cursor = "";
}

function isBannerTarget(target) {
  return Boolean(overlayDiv && (target === overlayDiv || overlayDiv.contains(target)));
}

function enableElementPicker(sendResponse) {
  if (isSelecting) return;
  isSelecting = true;

  // Create a visual indicator banner at the top of the page
  overlayDiv = document.createElement('div');
  overlayDiv.style.cssText = `
    position: fixed; top: 0; left: 0; width: 100%; background: #2563eb; color: white;
    text-align: center; padding: 10px; font-family: sans-serif; font-size: 14px;
    z-index: 999999; box-shadow: 0 4px 6px rgba(0,0,0,0.1); cursor: pointer;
  `;
  overlayDiv.textContent = "ReaderA: Click any chart, graph, or image on the page to select it (Click here or press ESC to cancel).";
  document.body.appendChild(overlayDiv);

  let highlightedElement = null;

  function onMouseOver(e) {
    if (isBannerTarget(e.target)) {
      if (highlightedElement) {
        clearElementHighlight(highlightedElement);
        highlightedElement = null;
      }
      return;
    }

    if (highlightedElement && highlightedElement !== e.target) {
      clearElementHighlight(highlightedElement);
    }

    highlightedElement = e.target;
    if (highlightedElement) {
      highlightedElement.style.outline = "3px solid #2563eb";
      highlightedElement.style.cursor = "crosshair";
    }
  }

  function onMouseOut(e) {
    if (isBannerTarget(e.target)) return;
    clearElementHighlight(e.target);
    if (highlightedElement === e.target) {
      highlightedElement = null;
    }
  }

  function cleanup() {
    isSelecting = false;
    document.removeEventListener('mouseover', onMouseOver, true);
    document.removeEventListener('mouseout', onMouseOut, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
    if (highlightedElement) {
      clearElementHighlight(highlightedElement);
      highlightedElement = null;
    }
    if (overlayDiv) {
      overlayDiv.remove();
      overlayDiv = null;
    }
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();

    if (isBannerTarget(e.target)) {
      cleanup();
      sendResponse({ success: false, error: "Selection cancelled by user." });
      return;
    }

    const target = e.target || highlightedElement;
    cleanup();

    if (!target) {
      sendResponse({ success: false, error: "No element selected." });
      return;
    }

    // Extract asset based on type
    extractElementData(target, sendResponse);
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      cleanup();
      sendResponse({ success: false, error: "Selection cancelled." });
    }
  }

  document.addEventListener('mouseover', onMouseOver, true);
  document.addEventListener('mouseout', onMouseOut, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown, true);
}

async function extractElementData(element, sendResponse) {
  try {
    if (element.tagName === "CANVAS") {
      const pngDataUrl = canvasToSafePng(element);
      if (pngDataUrl) {
        sendResponse({ success: true, image: pngDataUrl });
        return;
      }
      sendResponse({
        success: true,
        needsViewportCrop: true,
        rect: getElementRect(element)
      });
      return;
    }

    if (element.tagName === "IMG") {
      const pngDataUrl = await imgToSafePng(element);
      if (pngDataUrl) {
        sendResponse({ success: true, image: pngDataUrl });
        return;
      }
      sendResponse({
        success: true,
        needsViewportCrop: true,
        rect: getElementRect(element)
      });
      return;
    }

    const svgEl = element.tagName === "SVG" ? element : element.closest("svg");
    if (svgEl) {
      const pngDataUrl = await svgToSafePng(svgEl);
      sendResponse({ success: true, image: pngDataUrl });
      return;
    }

    const innerCanvas = element.querySelector("canvas");
    if (innerCanvas) {
      const pngDataUrl = canvasToSafePng(innerCanvas);
      if (pngDataUrl) {
        sendResponse({ success: true, image: pngDataUrl });
        return;
      }
      sendResponse({
        success: true,
        needsViewportCrop: true,
        rect: getElementRect(innerCanvas)
      });
      return;
    }

    const innerImg = element.querySelector("img");
    if (innerImg) {
      const pngDataUrl = await imgToSafePng(innerImg);
      if (pngDataUrl) {
        sendResponse({ success: true, image: pngDataUrl });
        return;
      }
      sendResponse({
        success: true,
        needsViewportCrop: true,
        rect: getElementRect(innerImg)
      });
      return;
    }

    const innerSvg = element.querySelector("svg");
    if (innerSvg) {
      const pngDataUrl = await svgToSafePng(innerSvg);
      sendResponse({ success: true, image: pngDataUrl });
      return;
    }

    sendResponse({
      success: false,
      error: "Selected element does not contain a recognizable chart, image, or canvas."
    });
  } catch (e) {
    sendResponse({
      success: false,
      error: "Unable to extract graphic data."
    });
  }
}

function getElementRect(el) {
  const r = el.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return {
    x: r.left * dpr,
    y: r.top * dpr,
    width: r.width * dpr,
    height: r.height * dpr
  };
}

function canvasToSafePng(canvas) {
  try {
    return canvas.toDataURL("image/png");
  } catch (_) {
    return null;
  }
}

async function imgToSafePng(img) {
  if (!img.src) return null;

  // 1. Try drawing the already-loaded DOM image if not tainted
  if (img.complete && img.naturalWidth > 0) {
    try {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      return c.toDataURL("image/png");
    } catch (_) {
      // Tainted canvas; try fetch + Blob next
    }
  }

  // 2. Fetch as Blob (works when CORS allows or for same-origin/data URLs)
  try {
    const res = await fetch(img.src, { mode: "cors", credentials: "omit" });
    if (!res.ok) return null;
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
    return c.toDataURL("image/png");
  } catch (_) {
    return null;
  }
}

function inlineComputedStyles(sourceEl, targetEl) {
  const computed = window.getComputedStyle(sourceEl);
  const props = [
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-dasharray",
    "opacity",
    "font-family",
    "font-size",
    "font-weight",
    "text-anchor",
    "color",
    "display",
    "visibility"
  ];
  const styleParts = [];
  for (const prop of props) {
    const val = computed.getPropertyValue(prop);
    if (val) styleParts.push(`${prop}:${val}`);
  }
  if (styleParts.length > 0) {
    const existing = targetEl.getAttribute("style");
    targetEl.setAttribute(
      "style",
      existing ? `${existing};${styleParts.join(";")}` : styleParts.join(";")
    );
  }

  const srcChildren = sourceEl.children;
  const dstChildren = targetEl.children;
  for (let i = 0; i < srcChildren.length; i++) {
    if (dstChildren[i]) {
      inlineComputedStyles(srcChildren[i], dstChildren[i]);
    }
  }
}

async function svgToSafePng(svgEl) {
  const clone = svgEl.cloneNode(true);
  inlineComputedStyles(svgEl, clone);

  const rect = svgEl.getBoundingClientRect();
  const width =
    Math.round(rect.width) ||
    Number(svgEl.getAttribute("width")) ||
    800;
  const height =
    Math.round(rect.height) ||
    Number(svgEl.getAttribute("height")) ||
    600;

  if (!clone.getAttribute("xmlns")) {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  if (!clone.getAttribute("xmlns:xlink")) {
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  }
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([serialized], {
    type: "image/svg+xml;charset=utf-8"
  });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const bitmap = await createImageBitmap(blobUrl);
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
