(async function () {

  const data = await chrome.storage.sync.get(["adBlockEnabled", "adBlockDomains", "whitelist"])
  const localData = await chrome.storage.local.get(["adPausedSites", "gifBlockSites"])

  let enabled       = data.adBlockEnabled !== false
  let customDomains = data.adBlockDomains || []
  // ── load whitelist từ popup để miễn chặn cosmetic ──
  let userWhitelist = data.whitelist || []

  const currentHost = location.hostname.replace(/^www\./, "")
  // Host của trang trên cùng (iframe quảng cáo cũng theo trạng thái pause của trang chủ)
  let topHost = currentHost
  try {
    const ao = location.ancestorOrigins
    if (ao && ao.length) topHost = new URL(ao[ao.length - 1]).hostname.replace(/^www\./, "")
  } catch (e) {}
  let pausedSites = localData.adPausedSites || []
  let sitePaused  = pausedSites.includes(topHost)

  // ── MỚI: danh sách trang được bật chặn GIF/video quảng cáo (nút trong popup) ──
  let gifSites = localData.gifBlockSites || []

  // Kiểm tra blacklist từ storage.sync
  const syncData2 = await chrome.storage.sync.get("blacklist")
  const blacklist  = syncData2.blacklist || []
  const isBlacklisted = () => blacklist.some(b => currentHost === b || currentHost.endsWith("." + b))

  // enabled thực tế = bật globally VÀ (trang không bị pause HOẶC trang trong blacklist)
  function isEffectivelyEnabled() { return enabled && (!sitePaused || isBlacklisted()) }

  // Chặn GIF hoàn toàn độc lập: chỉ phụ thuộc vào nút GIF của từng trang
  // (không liên quan công tắc "Chặn quảng cáo" hay nút ⏸ Trang này)
  function isGifBlockOn() { return gifSites.includes(topHost) }

  // Gắn thuộc tính lên <html> để cosmetic.css biết khi nào phải tắt
  function syncPauseAttr() {
    document.documentElement.toggleAttribute("data-pb-paused", !isEffectivelyEnabled())
  }
  syncPauseAttr()

  // ── kiểm tra domain có trong whitelist popup không ──
  function isUserWhitelisted(domain) {
    if (!domain) return false
    return userWhitelist.some(w => domain === w || domain.endsWith("." + w) || w.endsWith("." + domain))
  }

  // 1 listener duy nhất cho tất cả storage changes
  chrome.storage.onChanged.addListener(changes => {
    if (changes.adBlockEnabled) enabled = changes.adBlockEnabled.newValue !== false
    if (changes.adBlockDomains) customDomains = changes.adBlockDomains.newValue || []
    if (changes.adPausedSites) {
      pausedSites = changes.adPausedSites.newValue || []
      sitePaused  = pausedSites.includes(topHost)
    }
    if (changes.whitelist) userWhitelist = changes.whitelist.newValue || []
    if (changes.gifBlockSites) {
      gifSites = changes.gifBlockSites.newValue || []
      if (isGifBlockOn()) gifScan(); else gifShowAll()
    }

    // Chỉ thay đổi liên quan chặn quảng cáo mới cần quét lại
    if (changes.adBlockEnabled || changes.adBlockDomains || changes.adPausedSites || changes.whitelist) {
      syncPauseAttr()
      if (!isEffectivelyEnabled()) showAll()
      else { showAll(); scanMultiple() }
    }
  })

  const BUILTIN_DOMAINS = [
    "one88","vsbet","bec88","f8bet","ok9","in88","ball88","3bet","fabet",
    "i9.top","i9top","jun88","w88","188bet","fun88","vn88","sunwin",
    "b52","go88","sv88","789bet","8xbet","kubet","k8","hi88","mu88",
    "win79","zowin","zo.win","sun.win","nhatvip","hayvip","hay.win",
    "doubleclick","googlesyndication","adnxs","exoclick","trafficjunky",
    "propellerads","popads","taboola","outbrain","adcash","mgid",
    "adsterra","clickadu","hilltopads","popcash","revcontent"
  ]

  const GAMBLING_KEYWORDS = [
    "bet","casino","poker","slot","baccarat","jackpot","roulette",
    "lottery","lotto","gamble","wager","sportsbet","esport"
  ]

  const SPORTS_KEYWORDS = [
    "ball","sport","soccer","football","tennis","boxing","game","match","cup","league"
  ]

  const SUSPICIOUS_TLDS = [
    ".site",".click",".xyz",".top",".live",".online",".fun",
    ".icu",".cyou",".cfd",".sbs",".monster",".quest",".link",
    ".work",".gq",".ml",".cf",".ga",".tk",".pw",".bid",".win"
  ]

  const SAFE_DOMAINS = [
    "google.com","googleapis.com","gstatic.com","youtube.com","youtu.be","docs.google.com",
    "facebook.com","fbcdn.net","twitter.com","x.com","instagram.com",
    "wikipedia.org","github.com","cloudflare.com","cloudflare.net",
    "jsdelivr.net","unpkg.com","jquery.com","cdnjs.cloudflare.com",
    "microsoft.com","apple.com","amazon.com","netflix.com","spotify.com",
    "tiktok.com","zalo.me","vnexpress.net","dantri.com.vn",
    "tuoitre.vn","thanhnien.vn","kenh14.vn","24h.com.vn","zing.vn",
    "bootstrap","fontawesome","cdnjs"
  ]

  const BANNER_RATIOS = [
    { w: 728,  h: 90  },
    { w: 970,  h: 90  },
    { w: 970,  h: 250 },
    { w: 300,  h: 250 },
    { w: 336,  h: 280 },
    { w: 320,  h: 50  },
    { w: 320,  h: 100 },
    { w: 300,  h: 600 },
    { w: 160,  h: 600 },
    { w: 468,  h: 60  },
    { w: 234,  h: 60  },
    { w: 1200, h: 200 },
    { w: 1200, h: 300 },
  ]
  const MIN_WIDE_RATIO = 4.0
  const MIN_SIZE_PX    = 200

  function extractDomain(str) {
    if (!str) return ""
    try { return new URL(str, location.href).hostname.toLowerCase().replace(/^www\./, "") }
    catch (e) { return str.toLowerCase() }
  }

  function isSafe(domain) {
    if (!domain) return true
    if (domain === location.hostname.replace(/^www\./, "")) return true
    // domain trong whitelist người dùng → coi là an toàn
    if (isUserWhitelisted(domain)) return true
    return SAFE_DOMAINS.some(s => domain === s || domain.endsWith("." + s) || s.includes(domain))
  }

  function isGamblingDomain(domain) {
    if (!domain || isSafe(domain)) return false
    const d    = domain.toLowerCase()
    const name = d.split(".")[0]
    const tld  = "." + d.split(".").slice(-1)[0]

    if (BUILTIN_DOMAINS.some(bd => d.includes(bd))) return true
    if (customDomains.some(cd => d === cd || d.endsWith("." + cd))) return true
    if (GAMBLING_KEYWORDS.some(kw => d.includes(kw))) return true
    if (SPORTS_KEYWORDS.some(kw => name.includes(kw) && /\d/.test(name))) return true

    const hasSuspiciousTLD = SUSPICIOUS_TLDS.includes(tld)
    const isShort          = name.length <= 12
    if ((isShort || hasSuspiciousTLD) && /[a-z]/i.test(name)) {
      if (/(\d)\1/.test(name)) return true
      if (/88|99|77|168|368|789|888|365/.test(name)) return true
    }

    if (hasSuspiciousTLD) {
      const digits   = (name.match(/\d/g) || []).length
      const hasVowel = /[aeiou]/i.test(name)
      if (name.length <= 10) return true
      if (digits / name.length > 0.3) return true
      if (!hasVowel && name.length <= 12) return true
    }

    return false
  }

  function matchesAd(str) {
    if (!str) return false
    const domain = extractDomain(str)
    // domain trong whitelist → không chặn
    if (isUserWhitelisted(domain)) return false
    if (isGamblingDomain(domain)) return true
    if (!isSafe(domain)) {
      try {
        const path = new URL(str, location.href).pathname
        if (/^\/(ad[s\d_\-]?|click|track|banner|pixel|imp|redir|go\/|out\/)/i.test(path)) return true
      } catch (e) {}
    }
    return false
  }

  function isBannerRatio(w, h) {
    if (w < MIN_SIZE_PX && h < MIN_SIZE_PX) return false
    for (const r of BANNER_RATIOS) {
      if (Math.abs(w - r.w) < 40 && Math.abs(h - r.h) < 25) return true
    }
    if (w > 400 && h > 0 && w / h > MIN_WIDE_RATIO) return true
    return false
  }

  function getExternalHref(el) {
    const a = el.tagName === "A" ? el : el.closest("a")
    if (!a) return null
    const href = a.getAttribute("href") || ""
    if (!href || href.startsWith("#") || href.startsWith("javascript")) return null
    try {
      const url = new URL(href, location.href)
      if (url.hostname !== location.hostname) return href
    } catch (e) {}
    return null
  }

  // Track tất cả element đã ẩn để bỏ ẩn lại khi pause/unpause
  const hiddenList = []

  // Bỏ ẩn tất cả element đã bị ẩn — dùng khi tắt/pause ad blocker
  function showAll() {
    for (let i = hiddenList.length - 1; i >= 0; i--) {
      const el = hiddenList[i]
      if (el && el.__pbAdHidden) {
        el.__pbAdHidden = false
        el.style.removeProperty("display")
      }
    }
    hiddenList.length = 0
  }

  function hideEl(el) {
    if (!el || el.__pbAdHidden) return false
    el.__pbAdHidden = true
    el.style.setProperty("display", "none", "important")
    hiddenList.push(el)
    return true
  }

  // ════════════════════════════════════════════════════════════
  //  CHẶN GIF / VIDEO QUẢNG CÁO — chỉ chạy trên trang được bật
  //  Quảng cáo kiểu này thường là 1 <iframe> about:blank do script
  //  tạo ra, bên trong chỉ có <video autoplay loop muted> + ảnh
  //  tracking. Vì about:blank cùng origin với trang cha nên trang
  //  cha đọc được iframe.contentDocument và nhìn thấy video bên trong.
  // ════════════════════════════════════════════════════════════

  function isBlankFrame(f) {
    const src = (f.getAttribute("src") || "").trim().toLowerCase()
    return src === "" || src === "about:blank" || src === "about:srcdoc" ||
           src.startsWith("javascript:") || f.hasAttribute("srcdoc")
  }

  function getFrameVideos(f) {
    try {
      const doc = f.contentDocument          // cross-origin sẽ ném lỗi → bỏ qua
      return doc ? Array.from(doc.querySelectorAll("video")) : []
    } catch (e) { return [] }
  }

  // Video kiểu GIF: tự chạy, lặp, tắt tiếng, không có thanh điều khiển
  function isGifLikeVideo(v) {
    return v.loop && v.autoplay && (v.muted || v.defaultMuted) && !v.controls
  }

  // Danh sách ẩn riêng của chặn GIF (không dính tới ad blocker)
  const gifHiddenList = []

  function gifHideEl(el) {
    if (!el) return
    if (!el.__pbGifHidden) { el.__pbGifHidden = true; gifHiddenList.push(el) }
    el.style.setProperty("display", "none", "important")
  }

  function gifShowAll() {
    for (const el of gifHiddenList) {
      el.__pbGifHidden = false
      if (!el.__pbAdHidden) el.style.removeProperty("display")
      const vids = el.__pbVideos
      if (vids) {
        el.__pbVideos = null
        vids.forEach(v => {
          try { const p = v.play(); if (p && p.catch) p.catch(() => {}) } catch (e) {}
        })
      }
    }
    gifHiddenList.length = 0
  }

  // Ẩn phần tử + tối đa 2 lớp bọc nếu lớp bọc chỉ chứa mỗi nó
  function gifHide(el, videos) {
    videos.forEach(v => { try { v.pause() } catch (e) {} })
    el.__pbVideos = videos
    gifHideEl(el)
    let target = el
    for (let i = 0; i < 2; i++) {
      const p = target.parentElement
      if (!p || p === document.body || p === document.documentElement) break
      if (p.children.length !== 1) break
      target = p
      gifHideEl(target)
    }
  }

  function gifCheckEl(el) {
    if (!el || el.__pbGifHidden || !isGifBlockOn()) return
    if (el.tagName === "IFRAME") {
      if (!isBlankFrame(el)) return
      const vids = getFrameVideos(el)
      if (vids.length) gifHide(el, vids)
    } else if (el.tagName === "VIDEO") {
      if (isGifLikeVideo(el)) gifHide(el.closest("a") || el, [el])
    }
  }

  function gifScan() {
    if (!isGifBlockOn()) return
    document.querySelectorAll("iframe, video").forEach(gifCheckEl)
    // Giữ trạng thái ẩn và dọn phần tử đã bị gỡ khỏi DOM
    for (let i = gifHiddenList.length - 1; i >= 0; i--) {
      const el = gifHiddenList[i]
      if (!el.isConnected) { gifHiddenList.splice(i, 1); continue }
      if (el.style.display !== "none") el.style.setProperty("display", "none", "important")
    }
  }

  // Nội dung iframe about:blank được ghi vào SAU khi iframe tạo ra → quét định kỳ
  setInterval(gifScan, 300)

  // ════════════════════════════════════════════════════════════

  function quickCheck(el) {
    if (!el || el.__pbAdHidden || !isEffectivelyEnabled()) return
    const tag  = el.tagName
    const src  = el.getAttribute("src") || ""
    const href = el.getAttribute("href") || ""
    if ((tag === "IMG" || tag === "IFRAME") && matchesAd(src)) {
      hideEl(el.closest("a") || el); return
    }
    if (tag === "A" && matchesAd(href) && el.querySelector("img, canvas, video, iframe")) {
      hideEl(el)
    }
  }

  function checkElement(el) {
    if (!isEffectivelyEnabled() || !el || el.__pbAdHidden) return
    const tag = el.tagName
    if (!tag) return

    if (tag === "IMG" && !el.complete) {
      quickCheck(el)
      el.addEventListener("load", () => { if (!el.__pbAdHidden) checkElement(el) }, { once: true })
      return
    }

    const w = el.getBoundingClientRect().width  || el.naturalWidth  || el.offsetWidth
    const h = el.getBoundingClientRect().height || el.naturalHeight || el.offsetHeight

    if (w === 0 && h === 0) { quickCheck(el); return }

    if (tag === "IFRAME" || tag === "IMG") {
      if (matchesAd(el.getAttribute("src") || "")) { hideEl(el.closest("a") || el); return }
    }
    if (tag === "A") {
      const href = el.getAttribute("href") || ""
      if (matchesAd(href)) {
        const hasImg = el.querySelector("img, canvas, video, iframe")
        if (hasImg || (w > MIN_SIZE_PX && h > 20)) { hideEl(el); return }
      }
    }

    // Hình dạng banner + link đến domain CỜ BẠC → ẩn
    // KHÔNG ẩn chỉ vì có link ngoài (tránh chặn nhầm kết quả tìm kiếm)
    if (isBannerRatio(w, h)) {
      const extHref = getExternalHref(el)
      if (extHref) {
        const extDomain = extractDomain(extHref)
        if (isUserWhitelisted(extDomain)) return
        if (isGamblingDomain(extDomain)) { hideEl(el.closest("a") || el); return }
      }
      if (tag === "IFRAME") {
        const src = el.getAttribute("src") || ""
        if (src && !src.startsWith(location.origin) && src !== "about:blank") {
          const srcDomain = extractDomain(src)
          if (isUserWhitelisted(srcDomain)) return
          if (isGamblingDomain(srcDomain)) { hideEl(el); return }
        }
      }
    }

    if (tag === "IMG" && isBannerRatio(w, h)) {
      const extHref = getExternalHref(el)
      if (extHref) {
        const extDomain = extractDomain(extHref)
        if (isUserWhitelisted(extDomain)) return
        if (isGamblingDomain(extDomain)) { hideEl(el.closest("a") || el); return }
      }
    }
  }

  function scan() {
    if (!isEffectivelyEnabled()) return
    document.querySelectorAll("img, iframe, a").forEach(checkElement)
  }

  function scanMultiple() {
    scan()
    setTimeout(scan, 500)
    setTimeout(scan, 1500)
    setTimeout(scan, 3000)
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanMultiple)
  } else {
    scanMultiple()
  }

  window.addEventListener("load", () => { scan(); setTimeout(scan, 1000) })

  new MutationObserver(mutations => {
    if (!isEffectivelyEnabled()) return
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue
        quickCheck(node)
        checkElement(node)
        if (node.querySelectorAll) {
          node.querySelectorAll("img, iframe, a").forEach(el => {
            quickCheck(el)
            checkElement(el)
          })
        }
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true })

  // Observer riêng cho chặn GIF (độc lập với ad blocker)
  new MutationObserver(mutations => {
    if (!isGifBlockOn()) return
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue
        gifCheckEl(node)
        if (node.querySelectorAll) node.querySelectorAll("iframe, video").forEach(gifCheckEl)
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true })

  document.addEventListener("load", e => {
    const el = e.target
    if (el.tagName === "IMG" && !el.__pbAdHidden) checkElement(el)
  }, true)

})()

// ── Bộ chọn CSS tải từ GitHub (nút "Cập nhật chặn quảng cáo") ──
;(function () {
  const style = document.createElement("style")
  function apply(f) {
    const rules = ((f && f.selectors) || []).filter(s => {
      try { document.createDocumentFragment().querySelector(s); return true } catch (e) { return false }
    })
    style.textContent = rules
      .map(s => `html:not([data-pb-paused]) :is(${s}){display:none!important}`).join("\n")
    if (!style.isConnected) document.documentElement.append(style)
  }
  chrome.storage.local.get("remoteFilters", d => apply(d.remoteFilters))
  chrome.storage.onChanged.addListener(c => { if (c.remoteFilters) apply(c.remoteFilters.newValue) })
})()

// ── Bấm trái 3 lần vào banner (ảnh/video có link ra ngoài) → thêm domain vào danh sách chặn ──
;(function () {
  const WAIT = 600   // ms chờ cú bấm tiếp theo
  const NEVER = ["google.com", "youtube.com", "facebook.com", "github.com"]
  const norm = h => h.replace(/^www\./, "")
  let link = null, count = 0, timer = null

  window.addEventListener("click", e => {
    if (!e.isTrusted || e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return
    if (document.documentElement.hasAttribute("data-pb-paused")) return
    const a = e.target.closest && e.target.closest("a[href]")
    if (!a || !a.querySelector("img, video") || !/^https?:$/.test(a.protocol)) return
    const host = norm(a.hostname), here = norm(location.hostname)
    const same = (x, y) => x === y || x.endsWith("." + y)
    if (same(host, here) || same(here, host) || NEVER.some(n => same(host, n))) return

    e.preventDefault()
    e.stopImmediatePropagation()
    clearTimeout(timer)
    if (a !== link) { link = a; count = 0 }
    count++

    if (count >= 3) {
      link = null
      a.style.setProperty("display", "none", "important")
      chrome.storage.sync.get("adBlockDomains", d => {
        const list = d.adBlockDomains || []
        if (!list.includes(host)) list.push(host)
        chrome.storage.sync.set({ adBlockDomains: list }, () =>
          chrome.runtime.sendMessage({ type: "AD_BLOCK_TOGGLE" }).catch(() => {}))
      })
      return
    }
    // Không đủ 3 lần → mở link như bình thường
    timer = setTimeout(() => {
      link = null
      if (a.target === "_blank") chrome.runtime.sendMessage({ type: "OPEN_LINK", url: a.href }).catch(() => {})
      else location.assign(a.href)
    }, WAIT)
  }, true)
})()
