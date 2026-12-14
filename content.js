(async function () {

  const data  = await chrome.storage.sync.get(["enabled", "whitelist", "blacklist", "blankBlockEnabled"])
  const local = await chrome.storage.local.get("adPausedSites")

  // Host của trang trên cùng (iframe quảng cáo cũng phải theo trạng thái pause của trang chủ)
  let topHost = location.hostname.replace(/^www\./, "")
  try {
    const ao = location.ancestorOrigins
    if (ao && ao.length) topHost = new URL(ao[ao.length - 1]).hostname.replace(/^www\./, "")
  } catch (e) {}

  const whitelist = data.whitelist || []
  const blacklist = data.blacklist || []
  const host      = location.hostname.replace(/^www\./, "")

  let enabled     = data.enabled !== false
  let blankBlock  = data.blankBlockEnabled !== false
  // Kiểm tra trang hiện tại có đang bị tạm dừng không
  let paused      = (local.adPausedSites || []).includes(topHost)

  let preBlock = new Set()

  chrome.storage.local.get("preBlockList", d => {
    const raw = d.preBlockList || {}
    if (raw[host]) preBlock = new Set(raw[host])
    pushConfig()
  })

  function buildConfig() {
    return {
      // active = false nếu extension tắt hoàn toàn HOẶC trang đang tạm dừng
      active:    enabled && !paused,
      paused,
      blankBlock,
      host,
      whitelist,
      blacklist,
      preBlock: Array.from(preBlock)
    }
  }

  function pushConfig() {
    window.postMessage({ __pbConfig: buildConfig() }, "*")
  }

  pushConfig()
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", pushConfig, { once: true })
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") {
      if (changes.enabled)   enabled = changes.enabled.newValue !== false
      if (changes.blankBlockEnabled) blankBlock = changes.blankBlockEnabled.newValue !== false
      if (changes.whitelist) whitelist.splice(0, whitelist.length, ...(changes.whitelist.newValue || []))
      if (changes.blacklist) blacklist.splice(0, blacklist.length, ...(changes.blacklist.newValue || []))
    }
    if (area === "local" && changes.adPausedSites) {
      paused = (changes.adPausedSites.newValue || []).includes(topHost)
    }
    pushConfig()
  })

  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === "PREBLOCK_UPDATED") {
      const raw = msg.preBlockList || {}
      preBlock = new Set(raw[host] || [])
      pushConfig()
    }
  })

  window.addEventListener("message", e => {
    if (e.source !== window) return
    if (!e.data || !e.data.__pbBlocked) return
    chrome.runtime.sendMessage({
      type: "POPUP_BLOCKED_BY_DOM",
      url: e.data.url
    }).catch(() => {})
  })

})()
