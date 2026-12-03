/*
 * Regenerates _data/media.yml — the real pixel dimensions of every clip and
 * photo the galleries show, so a tile can be the shape of its content instead
 * of a guess. Run `just media`. Authoring-time only: the result is committed
 * and neither the site nor CI runs this.
 *
 * Videos, the hard way first. YouTube publishes no usable dimensions anywhere a
 * page can reach: its oEmbed answers `200x113` for everything (the *embed* box),
 * every thumbnail is a 1280x720 composite whatever the source, and the IFrame
 * API exposes nothing. The trick this used to rely on was the Shorts URL —
 * /shorts/<id> answers 200 for a vertical video and 303s to /watch for a
 * landscape one — which gives one bit, and gets even that wrong for a vertical
 * video uploaded as a normal one. Measured 2026-12-03: it called KVO8QH8ydek
 * (360x640), 6nxF5XSOLXI (1280x2276) and gSkmhUiG6Fs (1080x1920) landscape.
 *
 * So ask yt-dlp, which reads the real stream dimensions, and keep the Shorts
 * probe as the fallback for when it is not installed. Exact ratios matter
 * beyond orientation: of 41 clips only 17 are actually 16:9 and 10 are 9:16 —
 * the other 14 are 4:3, 1:1, 2436x1440 and stranger, and a tile that assumes
 * one of two shapes letterboxes every one of them.
 *
 * Images: dimensions come straight out of the JPEG header.
 */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, extname } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;

const have = (cmd) => {
  try {
    execFileSync("/bin/sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/*
 * Real stream dimensions for a batch of ids, in one yt-dlp call — it is a
 * network round trip per video, so asking 48 times separately is a minute of
 * waiting for no reason. Ids it cannot resolve are simply absent from the
 * result and fall through to the Shorts probe.
 */
function ytDlpSizes(ids) {
  if (!ids.length || !have("yt-dlp")) return {};
  try {
    const out = execFileSync(
      "yt-dlp",
      ["--no-warnings", "--ignore-errors", "--print", "%(id)s %(width)s %(height)s",
       ...ids.map((id) => `https://www.youtube.com/watch?v=${id}`)],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 22 },
    );
    const sizes = {};
    for (const line of out.split("\n")) {
      const [id, w, h] = line.trim().split(/\s+/);
      if (id && Number(w) > 0 && Number(h) > 0) sizes[id] = { width: Number(w), height: Number(h) };
    }
    return sizes;
  } catch {
    console.warn("  ! yt-dlp failed — falling back to the Shorts probe for every id");
    return {};
  }
}

async function isVertical(id) {
  const res = await fetch(`https://www.youtube.com/shorts/${id}`, {
    redirect: "manual",
    headers: { "user-agent": "Mozilla/5.0" },
  });
  if (res.status === 200) return true;
  if (res.status >= 300 && res.status < 400) return false;
  throw new Error(`unexpected status ${res.status} for ${id}`);
}

/** Width/height from a JPEG's SOF marker. */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

async function markdownFiles(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (/^(_site|node_modules|vendor|\.git|_drafts)$/.test(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await markdownFiles(path, out);
    else if (extname(entry.name) === ".md") out.push(path);
  }
  return out;
}

// --- videos referenced anywhere in the site ---------------------------------
const ids = new Set();
for (const file of await markdownFiles(REPO)) {
  const text = await readFile(file, "utf8");
  for (const m of text.matchAll(/\{%\s*include\s+video\s+[^%]*id=["']([^"']+)["']/g)) {
    ids.add(m[1].replace(/^.*(?:v=|youtu\.be\/|shorts\/)/, "").split(/[&?]/)[0]);
  }
}

const sorted = [...ids].sort();
const sizes = ytDlpSizes(sorted);
if (!Object.keys(sizes).length && sorted.length) {
  console.warn("  ! no yt-dlp — orientation only, and tiles will be 16:9 / 9:16 guesses");
}

const videos = {};
for (const id of sorted) {
  const size = sizes[id];
  if (size) {
    const { width, height } = size;
    const d = gcd(width, height);
    videos[id] = {
      width, height,
      aspect: `${width / d}:${height / d}`,
      orientation: height > width ? "portrait" : "landscape",
    };
    console.log(`  ${id}  ${width}x${height}  ${videos[id].orientation}`);
  } else {
    const vertical = await isVertical(id);
    videos[id] = { orientation: vertical ? "portrait" : "landscape", aspect: vertical ? "9:16" : "16:9" };
    console.log(`  ${id}  ${videos[id].orientation}  (Shorts probe — no exact size)`);
  }
}

// --- images in /img ----------------------------------------------------------
const images = {};
for (const name of (await readdir(join(REPO, "img"))).sort()) {
  const size = jpegSize(await readFile(join(REPO, "img", name)));
  if (!size) { console.warn(`  ${name}  (no JPEG header — skipped)`); continue; }
  const { width, height } = size;
  const d = gcd(width, height);
  images[`/img/${name}`] = {
    width, height,
    aspect: `${width / d}:${height / d}`,
    orientation: height > width ? "portrait" : "landscape",
  };
  console.log(`  ${name}  ${width}x${height}  ${images[`/img/${name}`].orientation}`);
}

const yaml = [
  "# Generated by `just media` (scripts/probe-media.mjs). Do not edit by hand.",
  "#",
  "# Video orientation cannot be read from any endpoint a page can reach —",
  "# see the script's header. It is probed server-side and committed here.",
  "videos:",
  ...Object.entries(videos).map(([id, v]) =>
    v.width
      ? `  "${id}": { orientation: ${v.orientation}, aspect: "${v.aspect}", width: ${v.width}, height: ${v.height} }`
      : `  "${id}": { orientation: ${v.orientation}, aspect: "${v.aspect}" }`),
  "images:",
  ...Object.entries(images).map(([path, i]) =>
    `  "${path}": { orientation: ${i.orientation}, aspect: "${i.aspect}", width: ${i.width}, height: ${i.height} }`),
  "",
].join("\n");

await writeFile(join(REPO, "_data/media.yml"), yaml);
console.log(`\nwrote _data/media.yml — ${Object.keys(videos).length} videos, ${Object.keys(images).length} images`);
