importScripts("filters-load.js")
let enabled = true   // mặc định bật, không cần cấu hình trang
let blankBlockEnabled = true   // công tắc nhanh: chặn tab about:blank
let pausedSites = new Set()  // host đang bị pause tạm thời

// Load pausedSites khi khởi động
// Service worker vừa thức dậy thì cài đặt chưa nạp xong → phải chờ `ready` rồi mới quyết định chặn
const readyPaused = new Promise(res => chrome.storage.local.get("adPausedSites", d => {
  (d.adPausedSites || []).forEach(h => pausedSites.add(h))
  syncPauseRules()
  res()
}))
// Domain mặc định luôn được cho phép — không bị popup blocker chặn
const DEFAULT_WHITELIST = [
  // Google
  "google.com", "google.com.vn", "docs.google.com", "drive.google.com",
  "sheets.google.com", "slides.google.com", "forms.google.com",
  "accounts.google.com", "mail.google.com",
  // Tìm kiếm
  "bing.com", "yahoo.com", "duckduckgo.com", "coccoc.com",
  "baidu.com", "yandex.com",
  // Mạng xã hội phổ biến
  "facebook.com", "twitter.com", "x.com", "instagram.com",
  "youtube.com", "tiktok.com", "linkedin.com",
  // Tin tức VN
  "vnexpress.net", "dantri.com.vn", "tuoitre.vn",
  "thanhnien.vn", "kenh14.vn", "24h.com.vn", "zingnews.vn"
]

let whitelist = [...DEFAULT_WHITELIST]
let blacklist = []
let blockedCount = 0
let popupAttempts = {}
let domFailures = {}

const readySync = new Promise(res => chrome.storage.sync.get(
  ["enabled", "whitelist", "blacklist", "blockedCount", "blankBlockEnabled"],
  data => {
    enabled      = data.enabled !== false
    // Merge user whitelist với default — default luôn có mặt
    const userWl = data.whitelist || []
    whitelist    = [...new Set([...DEFAULT_WHITELIST, ...userWl])]
    blacklist    = data.blacklist  || []
    blockedCount = data.blockedCount || 0
    blankBlockEnabled = data.blankBlockEnabled !== false
    updateBadge()
    // ── MỚI: sync lại ad rules sau khi load whitelist ──
    syncAdDomainRules()
    res()
  }
))
const ready = Promise.all([readyPaused, readySync])

chrome.storage.local.get("domFailures", data => {
  domFailures = data.domFailures || {}
})

chrome.storage.onChanged.addListener(changes => {
  if (changes.enabled)   enabled   = changes.enabled.newValue !== false
  if (changes.blankBlockEnabled) blankBlockEnabled = changes.blankBlockEnabled.newValue !== false
  if (changes.whitelist) {
    whitelist  = [...new Set([...DEFAULT_WHITELIST, ...(changes.whitelist.newValue || [])])]
    // ── MỚI: khi whitelist thay đổi → cập nhật lại ad block rules ──
    syncAdDomainRules()
  }
  if (changes.blacklist) blacklist  = changes.blacklist.newValue || []
})

function updateBadge() {
  if (!enabled) {
    chrome.action.setBadgeText({ text: "OFF" })
    chrome.action.setBadgeBackgroundColor({ color: "#aaa" })
    return
  }
  chrome.storage.local.get("blockedLog", data => {
    const log = data.blockedLog || []
    const since = Date.now() - 3600000
    const count = log.filter(e => e.time >= since).length
    chrome.action.setBadgeText({ text: count > 0 ? count.toString() : "" })
    chrome.action.setBadgeBackgroundColor({ color: "#ff2a55" })
  })
}

function incrementBlocked(url) {
  ready.then(() => incrementBlockedNow(url))
}

function incrementBlockedNow(url) {
  // Đảm bảo URL có protocol trước khi lưu
  if (url && url !== "about:blank" && !url.startsWith("http://") && !url.startsWith("https://")) {
    url = "https://" + url.replace(/^\/\//, "")
  }
  blockedCount++
  chrome.storage.sync.set({ blockedCount })
  updateBadge()
  chrome.storage.local.get("blockedLog", data => {
    const log = data.blockedLog || []
    log.push({ url, time: Date.now() })
    // Giữ log trong 24 giờ, tối đa 500 entries
    const cutoff = Date.now() - 86400000
    const trimmed = log.filter(e => e.time >= cutoff)
    const final = trimmed.slice(-500)
    chrome.storage.local.set({ blockedLog: final })
  })
}

function isValidPage(url) {
  if (!url) return false
  return url.startsWith("http://") || url.startsWith("https://")
}

function sameDomain(a, b) {
  return a === b || a.endsWith("." + b) || b.endsWith("." + a)
}

function isSitePaused(host) {
  return pausedSites.has((host || "").replace(/^www\./, ""))
}

function isWhitelisted(domain) {
  domain = (domain || "").replace(/^www\./, "")
  return whitelist.some(w => {
    w = w.replace(/^www\./, "")
    return domain === w || domain.endsWith("." + w)
  })
}

function isBlacklisted(domain) {
  return blacklist.some(b => domain === b || domain.endsWith("." + b))
}

function checkAutoWhitelist(domain) {
  const now = Date.now()
  if (!popupAttempts[domain]) popupAttempts[domain] = []
  popupAttempts[domain] = popupAttempts[domain].filter(t => now - t < 1000)
  popupAttempts[domain].push(now)
  if (popupAttempts[domain].length >= 3) {
    if (!isWhitelisted(domain) && !isBlacklisted(domain)) {
      whitelist.push(domain)
      chrome.storage.sync.set({ whitelist })
      chrome.runtime.sendMessage({ type: "WHITELIST_UPDATED" }).catch(() => {})
    }
    popupAttempts[domain] = []
    return true
  }
  return false
}

const FAILURE_THRESHOLD = 3
let preBlockList = {}

chrome.storage.local.get("preBlockList", data => {
  const raw = data.preBlockList || {}
  for (const [k, v] of Object.entries(raw)) {
    preBlockList[k] = new Set(v)
  }
  broadcastPreBlock()
})

function savePreBlockList() {
  const raw = {}
  for (const [k, v] of Object.entries(preBlockList)) {
    raw[k] = Array.from(v)
  }
  chrome.storage.local.set({ preBlockList: raw })
  broadcastPreBlock()
}

function broadcastPreBlock() {
  const payload = Object.fromEntries(
    Object.entries(preBlockList).map(([k, v]) => [k, Array.from(v)])
  )
  chrome.tabs.query({}, tabs => {
    for (const tab of tabs) {
      if (tab.id && tab.url && tab.url.startsWith("http")) {
        chrome.tabs.sendMessage(tab.id, {
          type: "PREBLOCK_UPDATED",
          preBlockList: payload
        }).catch(() => {})
      }
    }
  })
}

// ── Tự ghi nhớ: trang bị chặn nhiều lần → đưa vào danh sách chặn quảng cáo ──
// Domain hay dùng thật, không bao giờ tự thêm (tránh chặn nhầm)
const NEVER_AUTO_BLOCK = [
  "youtu.be", "googleapis.com", "gstatic.com", "github.com", "githubusercontent.com",
  "cloudflare.com", "jsdelivr.net", "microsoft.com", "live.com", "apple.com",
  "paypal.com", "zalo.me", "claude.ai", "recaptcha.net", "hcaptcha.com"
]

const normHost = h => (h || "").toLowerCase().replace(/^www\./, "")
const related = (a, b) => a === b || a.endsWith("." + b) || b.endsWith("." + a)

// Xử lý lần lượt từng việc để 2 popup cùng lúc không ghi đè nhau
let learnQueue = Promise.resolve()
function enqueue(task) {
  learnQueue = learnQueue.then(task).catch(e => console.warn("[PB] learn error:", e))
}

async function autoAddAdDomain(host) {
  const domain = normHost(host)
  if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(domain)) return

  const data = await chrome.storage.sync.get(["whitelist", "adBlockDomains"])
  const safe = [...DEFAULT_WHITELIST, ...NEVER_AUTO_BLOCK, ...(data.whitelist || [])]
  if (safe.some(w => related(domain, w))) return

  const list = data.adBlockDomains || []
  if (list.some(d => domain === d || domain.endsWith("." + d))) return
  list.push(domain)
  await chrome.storage.sync.set({ adBlockDomains: list })

  const { adAutoAddedDomains = [] } = await chrome.storage.local.get("adAutoAddedDomains")
  if (!adAutoAddedDomains.includes(domain)) adAutoAddedDomains.push(domain)
  await chrome.storage.local.set({ adAutoAddedDomains })

  syncAdDomainRules()
  chrome.runtime.sendMessage({ type: "AD_DOMAIN_AUTO_ADDED", domain }).catch(() => {})
}

function recordDomFailure(sourceHost, targetHost) {
  enqueue(async () => {
    // Đọc từ storage, vì service worker vừa thức dậy thì biến trong RAM còn rỗng
    const d = await chrome.storage.local.get(["domFailures", "preBlockList"])
    domFailures = d.domFailures || {}
    if (!domFailures[sourceHost]) domFailures[sourceHost] = {}
    const count = (domFailures[sourceHost][targetHost] || 0) + 1
    domFailures[sourceHost][targetHost] = count
    await chrome.storage.local.set({ domFailures })
    if (count < FAILURE_THRESHOLD) return

    const saved = d.preBlockList || {}
    preBlockList = Object.fromEntries(
      Object.entries(saved).map(([k, v]) => [k, new Set(v)])
    )
    if (!preBlockList[sourceHost]) preBlockList[sourceHost] = new Set()
    preBlockList[sourceHost].add(targetHost)
    savePreBlockList()
    await autoAddAdDomain(targetHost)
  })
}

// Nạp một lần các trang đã nhớ từ trước vào danh sách quảng cáo
enqueue(async () => {
  const d = await chrome.storage.local.get(["preBlockList", "preBlockMigrated"])
  if (d.preBlockMigrated) return
  for (const host of new Set(Object.values(d.preBlockList || {}).flat())) {
    await autoAddAdDomain(host)
  }
  await chrome.storage.local.set({ preBlockMigrated: true })
})

// Xoá domain khỏi danh sách quảng cáo → quên luôn số lần đã đếm
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.adBlockDomains) return
  const now = changes.adBlockDomains.newValue || []
  const removed = (changes.adBlockDomains.oldValue || []).filter(x => !now.includes(x))
  if (!removed.length) return
  enqueue(async () => {
    const d = await chrome.storage.local.get(["domFailures", "preBlockList", "adAutoAddedDomains"])
    const failures = d.domFailures || {}
    for (const targets of Object.values(failures)) {
      for (const t of Object.keys(targets)) {
        if (removed.includes(normHost(t))) delete targets[t]
      }
    }
    const pre = Object.fromEntries(Object.entries(d.preBlockList || {}).map(
      ([k, v]) => [k, v.filter(t => !removed.includes(normHost(t)))]
    ))
    domFailures = failures
    preBlockList = Object.fromEntries(Object.entries(pre).map(([k, v]) => [k, new Set(v)]))
    await chrome.storage.local.set({
      domFailures: failures,
      preBlockList: pre,
      adAutoAddedDomains: (d.adAutoAddedDomains || []).filter(x => !removed.includes(x))
    })
    broadcastPreBlock()
  })
})

// Nút "✅ Trắng" trong tab Quảng cáo
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type !== "AD_AUTO_WHITELIST_ADD" || !msg.domain) return
  enqueue(async () => {
    const { whitelist: wl = [] } = await chrome.storage.sync.get("whitelist")
    if (!wl.includes(msg.domain)) wl.push(msg.domain)
    await chrome.storage.sync.set({ whitelist: wl })
  })
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "SITE_PAUSE_UPDATED") {
    // Storage là nguồn dữ liệu chính, đọc lại để tránh mất dữ liệu khi service worker vừa thức dậy
    chrome.storage.local.get("adPausedSites", d => {
      pausedSites = new Set(d.adPausedSites || [])
      syncPauseRules().then(() => sendResponse({ ok: true }))
    })
    return true   // giữ kênh message mở cho sendResponse bất đồng bộ
  }
  if (msg.type === "POPUP_BLOCKED_BY_DOM") {
    incrementBlocked(msg.url)
    // Popup bị injector.js chặn cũng được đếm để ghi nhớ
    try {
      const sourceHost = new URL(sender.tab.url).hostname
      const target = new URL(msg.url, sender.url || sender.tab.url)
      if (/^https?:$/.test(target.protocol) && !sameDomain(sourceHost, target.hostname)) {
        recordDomFailure(sourceHost, target.hostname)
      }
    } catch (e) {}
  }
})

// BACKUP
chrome.webNavigation.onCreatedNavigationTarget.addListener(async details => {
  await ready
  if (!enabled) return

  chrome.tabs.get(details.sourceTabId, sourceTab => {
    if (chrome.runtime.lastError || !sourceTab) return
    if (!isValidPage(sourceTab.url)) return

    const isBlank = !details.url || details.url === "about:blank"
    if (!isBlank && !isValidPage(details.url)) return

    try {
      const sourceHost = new URL(sourceTab.url).hostname
      const SEARCH_ENGINES = [
        "google.com","google.com.vn","bing.com","yahoo.com",
        "duckduckgo.com","coccoc.com","baidu.com","yandex.com"
      ]
      const isFromSearch = SEARCH_ENGINES.some(s => sourceHost === s || sourceHost.endsWith("." + s))
      const sourceBlacklisted = isBlacklisted(sourceHost)

      // ── Tab about:blank / rỗng ──
      if (isBlank) {
        if (!blankBlockEnabled) return
        if (isFromSearch || isWhitelisted(sourceHost)) return
        if (isSitePaused(sourceHost) && !sourceBlacklisted) return
        chrome.tabs.remove(details.tabId)
        incrementBlocked("about:blank")
        return
      }

      const targetHost = new URL(details.url).hostname

      if (sameDomain(sourceHost, targetHost)) return
      // Trang đích HOẶC trang đang mở nằm trong danh sách trắng → không chặn
      if (isWhitelisted(targetHost) || isWhitelisted(sourceHost)) return
      // Trang nguồn đang bị pause → không chặn gì cả (trừ khi nằm trong blacklist)
      if (isSitePaused(sourceHost) && !sourceBlacklisted) return
      if (isFromSearch) return

      if (isBlacklisted(targetHost)) {
        chrome.tabs.remove(details.tabId)
        incrementBlocked(details.url)
        return
      }

      if (checkAutoWhitelist(targetHost)) return

      // DOM blocker thất bại → ghi nhận để học
      recordDomFailure(sourceHost, targetHost)
      chrome.tabs.remove(details.tabId)
      incrementBlocked(details.url)
    } catch (e) {}
  })
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "loading") return
  if (!tab.url || !tab.url.startsWith("http")) return

  chrome.scripting.executeScript({
    target: { tabId },
    files: ["injector.js"],
    injectImmediately: true
  }).catch(() => {})

  try {
    const host = new URL(tab.url).hostname
    if (preBlockList[host] && preBlockList[host].size > 0) {
      chrome.tabs.sendMessage(tabId, {
        type: "PREBLOCK_UPDATED",
        preBlockList: Object.fromEntries(
          Object.entries(preBlockList).map(([k, v]) => [k, Array.from(v)])
        )
      }).catch(() => {})
    }
  } catch (e) {}
})

// ── Ad Blocker — dynamic rules cho domain tùy chỉnh ───────────
// Rule ID tĩnh từ ad_rules.json: 1-20
// Rule ID động: bắt đầu từ 1000

const DYNAMIC_RULE_BASE_ID = 1000
const PAUSE_RULE_BASE_ID   = 50000   // rule "allowAllRequests" cho các trang bị pause

function syncPauseRules() {
  const addRules = [...pausedSites].map((host, i) => ({
    id: PAUSE_RULE_BASE_ID + i,
    priority: 2,
    action: { type: "allowAllRequests" },
    condition: { requestDomains: [host], resourceTypes: ["main_frame", "sub_frame"] }
  }))
  return chrome.declarativeNetRequest.getDynamicRules()
    .then(rules => {
      const removeRuleIds = rules.map(r => r.id).filter(id => id >= PAUSE_RULE_BASE_ID)
      return chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules })
    })
    .catch(e => console.warn("[PB] pause rule error:", e))
}

function buildDynamicRule(domain, id) {
  return {
    id,
    priority: 1,
    action: { type: "block" },
    condition: {
      urlFilter: `||${domain}^`,
      resourceTypes: ["script", "image", "xmlhttprequest", "sub_frame", "media", "stylesheet", "font"]
    }
  }
}

// ── MỚI: kiểm tra domain có trong whitelist không ──
function isDomainWhitelisted(domain) {
  return whitelist.some(w => domain === w || domain.endsWith("." + w) || w.endsWith("." + domain))
}

function syncAdDomainRules() {
  chrome.storage.sync.get(["adBlockEnabled", "adBlockDomains"], async data => {
    const remote = (await chrome.storage.local.get("remoteFilters")).remoteFilters
    const adEnabled = data.adBlockEnabled !== false
    const domains = [...new Set([...(data.adBlockDomains || []), ...((remote && remote.domains) || [])])]

    // Xóa tất cả dynamic rules cũ
    chrome.declarativeNetRequest.getDynamicRules(existingRules => {
      const removeIds = existingRules.map(r => r.id).filter(id => id < PAUSE_RULE_BASE_ID)

      // ── MỚI: lọc bỏ domain nào đã có trong whitelist ──
      const filteredDomains = adEnabled
        ? domains.filter(d => !isDomainWhitelisted(d))
        : []

      const addRules = filteredDomains.map((d, i) => buildDynamicRule(d, DYNAMIC_RULE_BASE_ID + i))

      chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: removeIds,
        addRules
      }).catch(e => console.warn("[PB] Dynamic rule error:", e))
    })

    // Bật/tắt static ruleset (ad_rules.json không lọc whitelist vì là static)
    if (adEnabled) {
      chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: ["ad_rules"],
        disableRulesetIds: []
      }).catch(() => {})
    } else {
      chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: [],
        disableRulesetIds: ["ad_rules"]
      }).catch(() => {})
    }
  })
}

// Đồng bộ khi service worker khởi động
syncAdDomainRules()

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "AD_BLOCK_TOGGLE" || msg.type === "AD_DOMAIN_ADDED") {
    syncAdDomainRules()
  }
})

// Mở lại link sau khi content script chờ xem có bấm 3 lần không
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === "OPEN_LINK" && /^https?:/.test(msg.url)) chrome.tabs.create({ url: msg.url })
})

// Nạp filters.json khi cài / Reload extension và khi mở Chrome
function reloadFilters() {
  loadLocalFilters().then(syncAdDomainRules).catch(e => console.warn("[PB] filters.json:", e))
}
chrome.runtime.onInstalled.addListener(reloadFilters)
chrome.runtime.onStartup.addListener(reloadFilters)
