// Xuất domain đã chặn thủ công ra filters.json (hoàn toàn trên máy)
;(function () {
  const btn = document.getElementById("exportBtn")
  const info = document.getElementById("updateInfo")

  btn.onclick = async () => {
    const { adBlockDomains = [], whitelist = [] } =
      await chrome.storage.local.get(["adBlockDomains", "whitelist"])
    const domains = [...new Set(adBlockDomains)]
      .filter(d => !whitelist.some(w => d === w || d.endsWith("." + w)))
    const data = {
      version: "1",
      domains,
      selectors: ['iframe[srcdoc*="$G$:"]', ".mask[data-onopen]", ".creative:has([data-onopen])"]
    }
    const a = document.createElement("a")
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }))
    a.download = "filters.json"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    info.textContent = `Đã xuất ${domains.length} domain`
  }
})()
