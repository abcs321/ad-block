// Đọc filters.json từ GitHub; nếu không tải được thì dùng bản filters.json nằm trong thư mục extension
const FILTERS_URL = "https://raw.githubusercontent.com/abcs321/ad-block/main/filters.json"
let filtersSource = "local"

async function readLocalFilters() {
  try {
    const res = await fetch(FILTERS_URL, { cache: "no-store" })
    if (!res.ok) throw new Error("HTTP " + res.status)
    const j = await res.json()
    filtersSource = "github"
    return j
  } catch (e) {
    filtersSource = "local"
    const res = await fetch(chrome.runtime.getURL("filters.json"), { cache: "no-store" })
    return res.json()
  }
}

async function loadLocalFilters() {
  const j = await readLocalFilters()
  if (!Array.isArray(j.domains) || !Array.isArray(j.selectors)) throw new Error("sai định dạng")
  const isDomain = d => typeof d === "string" && /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(d)
  const isSelector = s => typeof s === "string" && s.length < 300 && !/[{}]|\/\*/.test(s)
  const remoteFilters = {   // giữ tên khoá cũ để cosmetic.js dùng tiếp
    version: String(j.version || "?"),
    domains: [...new Set(j.domains.filter(isDomain))].slice(0, 2000),
    selectors: j.selectors.filter(isSelector).slice(0, 500)
  }
  await chrome.storage.local.set({ remoteFilters })
  return remoteFilters
}
