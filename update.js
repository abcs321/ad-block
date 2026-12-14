// Cập nhật danh sách chặn từ GitHub (chỉ tải DỮ LIỆU, Manifest V3 không cho tải code)
// Link "Raw" tới filters.json trong repo công khai
const UPDATE_URL = "https://raw.githubusercontent.com/abcs321/ad-block/refs/heads/main/filters.json"

;(function () {
  const btn = document.getElementById("updateBtn")
  const info = document.getElementById("updateInfo")
  const isDomain = d => typeof d === "string" && /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(d)
  const isSelector = s => typeof s === "string" && s.length < 300 && !/[{}]|\/\*/.test(s)
  const show = f => {
    info.textContent = f
      ? `Bản ${f.version}: ${f.domains.length} domain, ${f.selectors.length} bộ chọn`
      : "Chưa cập nhật lần nào"
  }
  chrome.storage.local.get("remoteFilters", d => show(d.remoteFilters))

  btn.onclick = async () => {
    btn.disabled = true
    info.textContent = "Đang tải..."
    try {
      const res = await fetch(UPDATE_URL, { cache: "no-store" })
      if (!res.ok) throw new Error("HTTP " + res.status)
      const j = await res.json()
      if (!Array.isArray(j.domains) || !Array.isArray(j.selectors)) throw new Error("sai định dạng")
      const remoteFilters = {
        version: String(j.version || "?"),
        domains: [...new Set(j.domains.filter(isDomain))].slice(0, 2000),
        selectors: j.selectors.filter(isSelector).slice(0, 500)
      }
      await chrome.storage.local.set({ remoteFilters })
      await chrome.runtime.sendMessage({ type: "AD_BLOCK_TOGGLE" }).catch(() => {})
      show(remoteFilters)
    } catch (e) {
      info.textContent = "Lỗi cập nhật: " + e.message
    }
    btn.disabled = false
  }
})()
