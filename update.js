;(function () {
  const loadBtn = document.getElementById("updateBtn")
  const exportBtn = document.getElementById("exportBtn")
  const info = document.getElementById("updateInfo")
  const show = f => {
    info.textContent = f
      ? `Bản ${f.version}: ${f.domains.length} domain, ${f.selectors.length} bộ chọn`
      : "Chưa nạp filters.json"
  }
  chrome.storage.local.get("remoteFilters", d => show(d.remoteFilters))

  // ── Nạp lại filters.json sau khi bạn sửa file ──
  loadBtn.onclick = async () => {
    loadBtn.disabled = true
    try {
      show(await loadLocalFilters())
      info.textContent += filtersSource === "github" ? " (từ GitHub)" : " (không tải được GitHub, dùng bản trong máy)"
      await chrome.runtime.sendMessage({ type: "AD_BLOCK_TOGGLE" }).catch(() => {})
    } catch (e) {
      info.textContent = "Lỗi nạp filters.json: " + e.message
    }
    loadBtn.disabled = false
  }

  // ── Xuất domain bị chặn: filters.json hiện có + domain của bạn ──
  exportBtn.onclick = async () => {
    exportBtn.disabled = true
    try {
      const base = await readLocalFilters()
      const { adBlockDomains = [], whitelist = [] } =
        await chrome.storage.sync.get(["adBlockDomains", "whitelist"])
      const mine = adBlockDomains.filter(d => !whitelist.some(w => d === w || d.endsWith("." + w)))
      const domains = [...new Set([...base.domains, ...mine])]
      const added = domains.length - base.domains.length
      const version = String((parseInt(base.version, 10) || 0) + (added ? 1 : 0))
      const text = JSON.stringify({ ...base, version, domains }, null, 2) + "\n"

      const a = document.createElement("a")
      a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }))
      a.download = "filters.json"
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      info.textContent = `Đã xuất ${domains.length} domain (${added} mới)`
    } catch (e) {
      info.textContent = "Lỗi xuất: " + e.message
    }
    exportBtn.disabled = false
  }
})()
