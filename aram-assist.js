// Aram Assist: recognizes champion icons from an uploaded lobby/loading screen
// screenshot and lists them ordered by current champion level (least XP first).

const AA_GRID = 20; // resolution of the color fingerprint used for matching
const AA_THUMB_SIZE = 64; // size of the crop thumbnail shown in results

let aaVersion = null;
let aaChampions = [];
let aaFingerprints = {}; // champ -> flat [r,g,b,...] fingerprint
let aaFingerprintsReady = false;

let aaImage = null; // uploaded screenshot as an HTMLImageElement
let aaMarkers = []; // { x, y, size, thumb, matches, selected }

function aaSetStatus(text) {
    const el = document.getElementById("aaStatus");
    if (el) el.textContent = text;
}

function aaInit() {
    if (!document.getElementById("aaResults")) return; // not on this page

    aaWireUpload();
    aaRenderResults();
    aaSetStatus("Loading champion icons for recognition...");

    getLatestVersion()
        .then(version => {
            aaVersion = version;
            return fetchChamps(version);
        })
        .then(champions => {
            aaChampions = champions;
            return aaBuildFingerprints();
        })
        .then(() => {
            aaFingerprintsReady = true;
            aaSetStatus("Ready. Upload a screenshot to get started.");
        })
        .catch(err => {
            console.error(err);
            aaSetStatus("Failed to load champion data. Check your connection and reload.");
        });
}

// Builds (or restores from cache) a color fingerprint for every champion icon
// so screenshot crops can be compared against them.
function aaBuildFingerprints() {
    const cacheKey = `aaFingerprints_${aaVersion}_${AA_GRID}`;
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
        try {
            const parsed = JSON.parse(cached);
            if (parsed && Object.keys(parsed).length === aaChampions.length) {
                aaFingerprints = parsed;
                return Promise.resolve();
            }
        } catch (e) {
            // fall through and rebuild below
        }
    }

    const canvas = document.createElement("canvas");
    canvas.width = AA_GRID;
    canvas.height = AA_GRID;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const loadOne = champ => new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
            ctx.clearRect(0, 0, AA_GRID, AA_GRID);
            ctx.drawImage(img, 0, 0, AA_GRID, AA_GRID);
            try {
                aaFingerprints[champ] = aaImageDataToVector(ctx);
            } catch (e) {
                // CORS or decode failure for this icon, skip it
            }
            resolve();
        };
        img.onerror = () => resolve();
        img.src = aaChampIconUrl(champ);
    });

    return Promise.all(aaChampions.map(loadOne)).then(() => {
        try {
            localStorage.setItem(cacheKey, JSON.stringify(aaFingerprints));
        } catch (e) {
            // storage full or unavailable, skip caching
        }
    });
}

// Reads the AA_GRID x AA_GRID image data currently drawn on a context and
// turns it into a flat, rounded [r,g,b,...] fingerprint vector.
function aaImageDataToVector(ctx) {
    const data = ctx.getImageData(0, 0, AA_GRID, AA_GRID).data;
    const vector = new Array(AA_GRID * AA_GRID * 3);
    for (let i = 0; i < AA_GRID * AA_GRID; i++) {
        vector[i * 3] = Math.round((data[i * 4] / 255) * 1000) / 1000;
        vector[i * 3 + 1] = Math.round((data[i * 4 + 1] / 255) * 1000) / 1000;
        vector[i * 3 + 2] = Math.round((data[i * 4 + 2] / 255) * 1000) / 1000;
    }
    return vector;
}

function aaDistance(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
        const d = a[i] - b[i];
        sum += d * d;
    }
    return sum;
}

function aaMatchChampion(vector) {
    const scored = [];
    for (const champ in aaFingerprints) {
        scored.push({ champ, dist: aaDistance(vector, aaFingerprints[champ]) });
    }
    scored.sort((a, b) => a.dist - b.dist);
    return scored.slice(0, 5);
}

function aaChampIconUrl(champ) {
    return `https://ddragon.leagueoflegends.com/cdn/${aaVersion}/img/champion/${champ}.png`;
}

function aaChampLevel(champ) {
    const level = CHAMPION_LEVELS[champ];
    return typeof level === "number" ? level : 0;
}

function aaWireUpload() {
    const fileInput = document.getElementById("aaFileInput");
    const uploadArea = document.getElementById("aaUploadArea");
    const slider = document.getElementById("aaSampleSize");
    const sliderValue = document.getElementById("aaSampleSizeValue");

    if (fileInput) {
        fileInput.addEventListener("change", e => {
            const file = e.target.files[0];
            if (file) aaLoadImageFile(file);
        });
    }

    if (uploadArea) {
        uploadArea.addEventListener("dragover", e => {
            e.preventDefault();
            uploadArea.classList.add("aa-dragover");
        });
        uploadArea.addEventListener("dragleave", () => {
            uploadArea.classList.remove("aa-dragover");
        });
        uploadArea.addEventListener("drop", e => {
            e.preventDefault();
            uploadArea.classList.remove("aa-dragover");
            const file = e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) aaLoadImageFile(file);
        });
    }

    document.addEventListener("paste", e => {
        if (!document.getElementById("aaResults")) return;
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (const item of items) {
            if (item.type && item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) aaLoadImageFile(file);
                break;
            }
        }
    });

    if (slider) {
        slider.addEventListener("input", () => {
            sliderValue.textContent = slider.value;
        });
    }
}

function aaLoadImageFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
        const img = new Image();
        img.onload = () => {
            aaImage = img;
            aaMarkers = [];
            document.getElementById("aaUploadArea").style.display = "none";
            document.getElementById("aaControls").style.display = "flex";
            document.getElementById("aaCanvasWrapper").style.display = "block";
            aaSetupCanvas();
            aaRenderResults();
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function aaSetupCanvas() {
    const canvas = document.getElementById("aaCanvas");
    canvas.width = aaImage.naturalWidth;
    canvas.height = aaImage.naturalHeight;
    canvas.onclick = aaHandleCanvasClick;
    aaDrawCanvas();
}

function aaDrawCanvas() {
    const canvas = document.getElementById("aaCanvas");
    const ctx = canvas.getContext("2d");
    ctx.drawImage(aaImage, 0, 0);

    aaMarkers.forEach((marker, i) => {
        const lineWidth = Math.max(2, canvas.width / 400);
        ctx.strokeStyle = "#ffd700";
        ctx.lineWidth = lineWidth;
        ctx.strokeRect(marker.x - marker.size / 2, marker.y - marker.size / 2, marker.size, marker.size);

        const labelSize = Math.max(16, canvas.width / 50);
        ctx.fillStyle = "#ffd700";
        ctx.font = `bold ${labelSize}px sans-serif`;
        ctx.fillText(String(i + 1), marker.x - marker.size / 2 + 2, marker.y - marker.size / 2 + labelSize);
    });
}

function aaHandleCanvasClick(e) {
    if (!aaFingerprintsReady) {
        aaSetStatus("Still loading champion icons, please wait a moment...");
        return;
    }

    const canvas = document.getElementById("aaCanvas");
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    const size = parseInt(document.getElementById("aaSampleSize").value, 10);
    aaAddMarker(x, y, size);
}

function aaAddMarker(x, y, size) {
    const half = size / 2;

    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = AA_GRID;
    cropCanvas.height = AA_GRID;
    const cropCtx = cropCanvas.getContext("2d", { willReadFrequently: true });
    cropCtx.drawImage(aaImage, x - half, y - half, size, size, 0, 0, AA_GRID, AA_GRID);
    const vector = aaImageDataToVector(cropCtx);

    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = AA_THUMB_SIZE;
    thumbCanvas.height = AA_THUMB_SIZE;
    thumbCanvas.getContext("2d").drawImage(aaImage, x - half, y - half, size, size, 0, 0, AA_THUMB_SIZE, AA_THUMB_SIZE);

    const matches = aaMatchChampion(vector);

    aaMarkers.push({
        x, y, size,
        thumb: thumbCanvas.toDataURL(),
        matches,
        selected: matches.length ? matches[0].champ : null
    });

    aaDrawCanvas();
    aaRenderResults();
}

function aaUndoMarker() {
    aaMarkers.pop();
    aaDrawCanvas();
    aaRenderResults();
}

function aaClearMarkers() {
    aaMarkers = [];
    aaDrawCanvas();
    aaRenderResults();
}

function aaReset() {
    aaImage = null;
    aaMarkers = [];
    document.getElementById("aaUploadArea").style.display = "block";
    document.getElementById("aaControls").style.display = "none";
    document.getElementById("aaCanvasWrapper").style.display = "none";
    document.getElementById("aaFileInput").value = "";
    aaRenderResults();
}

function aaRenderResults() {
    const container = document.getElementById("aaResults");
    if (!container) return;
    container.innerHTML = "";

    if (aaMarkers.length === 0) {
        container.innerHTML = '<p class="aa-empty">No champions identified yet. Upload a screenshot above and click on each champion icon.</p>';
        return;
    }

    const rows = aaMarkers.map((marker, index) => ({ marker, index }));
    rows.sort((a, b) => aaChampLevel(a.marker.selected) - aaChampLevel(b.marker.selected));

    rows.forEach(({ marker, index }) => {
        const level = aaChampLevel(marker.selected);
        const tierLabel = level === 0 ? "Pool" : (level >= 10 ? "10+" : String(level));

        const row = document.createElement("div");
        row.className = "aa-result-row";

        const indexEl = document.createElement("span");
        indexEl.className = "aa-marker-index";
        indexEl.textContent = `#${index + 1}`;

        const thumbImg = document.createElement("img");
        thumbImg.className = "aa-thumb";
        thumbImg.src = marker.thumb;
        thumbImg.alt = "crop";

        const matchImg = document.createElement("img");
        matchImg.className = "aa-match-icon";
        if (marker.selected) {
            matchImg.src = aaChampIconUrl(marker.selected);
            matchImg.alt = marker.selected;
        }

        const badge = document.createElement("span");
        badge.className = "aa-badge";
        badge.textContent = tierLabel;

        const select = document.createElement("select");
        select.className = "aa-champ-select";

        const seen = new Set();
        const addOption = (champ, label) => {
            if (seen.has(champ)) return;
            seen.add(champ);
            const opt = document.createElement("option");
            opt.value = champ;
            opt.textContent = label;
            if (champ === marker.selected) opt.selected = true;
            select.appendChild(opt);
        };

        marker.matches.forEach(m => addOption(m.champ, `${m.champ} (lvl ${aaChampLevel(m.champ)})`));
        if (marker.matches.length) {
            const divider = document.createElement("option");
            divider.disabled = true;
            divider.textContent = "──────────";
            select.appendChild(divider);
        }
        aaChampions.slice().sort().forEach(champ => addOption(champ, `${champ} (lvl ${aaChampLevel(champ)})`));

        select.addEventListener("change", () => {
            marker.selected = select.value;
            aaRenderResults();
        });

        const removeBtn = document.createElement("button");
        removeBtn.className = "aa-remove";
        removeBtn.textContent = "✕";
        removeBtn.title = "Remove this pick";
        removeBtn.addEventListener("click", () => {
            aaMarkers.splice(index, 1);
            aaDrawCanvas();
            aaRenderResults();
        });

        row.appendChild(indexEl);
        row.appendChild(thumbImg);
        row.appendChild(matchImg);
        row.appendChild(badge);
        row.appendChild(select);
        row.appendChild(removeBtn);
        container.appendChild(row);
    });
}

aaInit();
