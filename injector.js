(function () {

  if (window.__popupBlockerInstalled) return
  window.__popupBlockerInstalled = true

  let config = {
  active: true,   // ← đổi từ false: chặn ngay từ document_start
  host: location.hostname,
  whitelist: [],
  blacklist: [],
  preBlock: []
}

  window.addEventListener("message", e => {
    if (e.source !== window) return
    if (e.data && e.data.__pbConfig) config = e.data.__pbConfig
  })

  // ── Helpers ────────────────────────────────────────────────────

  function extractDomain(url) {
    try { return new URL(url, location.href).hostname.replace(/^www\./, "") }
    catch (e) { return null }
  }

  function currentDomain() {
    return location.hostname.replace(/^www\./, "")
  }

  function sameDomain(a, b) {
    if (!a || !b) return false
    return a === b || a.endsWith("." + b) || b.endsWith("." + a)
  }

  function isWhitelisted(d) {
    return config.whitelist.some(w => {
      w = String(w).replace(/^www\./, "")
      return d === w || d.endsWith("." + w)
    })
  }

  // Domain tìm kiếm — không bao giờ chặn link từ các trang này
  // Trang tìm kiếm, mạng xã hội, tin tức — không chặn link mở từ đây
  const SEARCH_ENGINES = [
    // Tìm kiếm
    "google.com","google.com.vn","bing.com","yahoo.com",
    "duckduckgo.com","coccoc.com","baidu.com","yandex.com",
    // Mạng xã hội
    "facebook.com","twitter.com","x.com","instagram.com",
    "youtube.com","tiktok.com","linkedin.com","reddit.com",
    "zalo.me","zaloapp.com",
    // Tin tức VN
    "vnexpress.net","dantri.com.vn","tuoitre.vn",
    "thanhnien.vn","kenh14.vn","24h.com.vn","zingnews.vn",
    "vietnamnet.vn","nhandan.vn","baomoi.com"
  ]

  // CAPTCHA — không bao giờ chặn popup/iframe từ những domain này
  const CAPTCHA_DOMAINS = [
    "recaptcha.net","recaptcha.google.com",
    "hcaptcha.com","newassets.hcaptcha.com","imgs.hcaptcha.com",
    "challenges.cloudflare.com","turnstile.com",
    "arkoselabs.com","client-api.arkoselabs.com",
    "funcaptcha.com","captcha.com"
  ]

  function isCaptchaDomain(domain) {
    if (!domain) return false
    return CAPTCHA_DOMAINS.some(c => domain === c || domain.endsWith("." + c))
  }

  function isSearchEngine(domain) {
    return SEARCH_ENGINES.some(s => domain === s || domain.endsWith("." + s))
  }

  function shouldBlock(url) {
    if (!config.active) return false
    const target = extractDomain(url)
    if (!target) return false
    if (sameDomain(target, currentDomain())) return false
    if (isWhitelisted(target)) return false
    if (isWhitelisted(currentDomain())) return false     // trang đang mở nằm trong danh sách trắng
    if (isCaptchaDomain(target)) return false          // ← CAPTCHA luôn được phép
    // Đang ở trang tìm kiếm → không chặn bất kỳ link nào
    if (isSearchEngine(currentDomain())) return false
    return true
  }
    function isBlankUrl(u) {
    if (u === undefined || u === null) return true
    const s = String(u).trim().toLowerCase()
    return s === "" || s === "about:blank" || s === "about:srcdoc"
  }

  // about:blank: chặn trừ khi đang ở trang tìm kiếm / trang trong whitelist
  function shouldBlockBlank() {
    if (!config.active) return false
    if (config.blankBlock === false) return false        // công tắc "Chặn about:blank" đang tắt
    const cur = currentDomain()
    return !isSearchEngine(cur) && !isWhitelisted(cur)
  }

  function shouldBlockHref(href) {
    return isBlankUrl(href) ? shouldBlockBlank() : shouldBlock(href)
  }

  function notifyBlocked(url) {
    window.postMessage({ __pbBlocked: true, url }, "*")
  }

  // ── 1. window.open ─────────────────────────────────────────────

    const _open = window.open
  Object.defineProperty(window, "open", {
    configurable: false,
    writable: false,
    value: function (url) {
      const block = isBlankUrl(url) ? shouldBlockBlank() : shouldBlock(url)
      if (block) {
        console.warn("[PB] window.open blocked:", url || "about:blank")
        notifyBlocked(url || "about:blank")
        return null
      }
      return _open.apply(this, arguments)
    }
  })

  // ── 2. <a target="_blank"> click ───────────────────────────────

  function patchAnchor(el) {
    if (!el || el.tagName !== "A" || el.__pbPatched) return
    const t = (el.getAttribute("target") || "").toLowerCase()
    if (t !== "_blank" && t !== "_new") return
    el.__pbPatched = true
    el.addEventListener("click", function (e) {
      const href = el.href || el.getAttribute("href") || ""
      if (!href || href.startsWith("javascript")) return
      if (shouldBlock(href)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        console.warn("[PB] anchor click blocked:", href)
        notifyBlocked(href)
      }
    }, true)
  }

  document.querySelectorAll("a[target]").forEach(patchAnchor)

  // ── 3. Override HTMLElement.prototype.click ────────────────────

  const _nativeClick = HTMLElement.prototype.click
  HTMLElement.prototype.click = function () {
    if (this.tagName === "A") {
      const t = (this.getAttribute("target") || "").toLowerCase()
      const href = this.href || this.getAttribute("href") || ""
      if ((t === "_blank" || t === "_new") && href && !href.startsWith("javascript")) {
        if (shouldBlock(href)) {
          console.warn("[PB] .click() blocked:", href)
          notifyBlocked(href)
          return
        }
      }
    }
    return _nativeClick.apply(this, arguments)
  }

  // ── 4. Override dispatchEvent ──────────────────────────────────
  // Bắt: el.dispatchEvent(new MouseEvent("click")) giả lập click

  const _dispatchEvent = EventTarget.prototype.dispatchEvent
  EventTarget.prototype.dispatchEvent = function (event) {
    if (
      event.type === "click" &&
      this.tagName === "A"
    ) {
      const t = (this.getAttribute("target") || "").toLowerCase()
      const href = this.href || this.getAttribute("href") || ""
      if ((t === "_blank" || t === "_new") && href && !href.startsWith("javascript")) {
        if (shouldBlock(href)) {
          console.warn("[PB] dispatchEvent click blocked:", href)
          notifyBlocked(href)
          return false
        }
      }
    }
    return _dispatchEvent.apply(this, arguments)
  }

  // ── 5. Override setTimeout / setInterval ──────────────────────
  // Bắt: setTimeout(() => window.open(...), 0) — gọi trễ để tránh blocker

  function wrapCallback(fn) {
    if (typeof fn !== "function") return fn
    return function () {
      return fn.apply(this, arguments)
    }
  }

  const _setTimeout = window.setTimeout
  window.setTimeout = function (fn, delay, ...args) {
    return _setTimeout.call(this, wrapCallback(fn), delay, ...args)
  }

  const _setInterval = window.setInterval
  window.setInterval = function (fn, delay, ...args) {
    return _setInterval.call(this, wrapCallback(fn), delay, ...args)
  }

  // ── 6. Chặn iframe cross-domain ───────────────────────────────
  // Bắt: <iframe src="https://otherdomain.com/popup"> được thêm động

  function checkIframe(el) {
    if (!el || el.tagName !== "IFRAME") return
    if (el.__pbIframePatched) return
    el.__pbIframePatched = true

    function evalIframeSrc(src) {
      if (!src || src.startsWith("javascript") || src === "about:blank") return
      // Khung phát video (cho phép toàn màn hình) → không chặn
      if (el.hasAttribute("allowfullscreen") || /fullscreen/i.test(el.getAttribute("allow") || "")) return
      if (shouldBlock(src)) {
        console.warn("[PB] iframe blocked:", src)
        notifyBlocked(src)
        el.removeAttribute("src")
        el.style.display = "none"
      }
    }

    evalIframeSrc(el.getAttribute("src"))

    // Theo dõi nếu src bị thay đổi sau khi thêm vào DOM
    new MutationObserver(() => {
      evalIframeSrc(el.getAttribute("src"))
    }).observe(el, { attributes: true, attributeFilter: ["src"] })
  }

  // Kiểm tra iframe hiện có
  document.querySelectorAll("iframe").forEach(checkIframe)

  // ── 7. form target="_blank" ────────────────────────────────────

  document.addEventListener("submit", function (e) {
    const form = e.target
    if (!form || !form.action) return
    const t = (form.getAttribute("target") || "").toLowerCase()
    if (t !== "_blank" && t !== "_new") return
    if (shouldBlock(form.action)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      console.warn("[PB] form blocked:", form.action)
      notifyBlocked(form.action)
    }
  }, true)

  // ── 8. MutationObserver tổng hợp ──────────────────────────────
  // Theo dõi mọi node mới thêm vào DOM

  new MutationObserver(mutations => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue
        // Anchor
        if (node.tagName === "A") patchAnchor(node)
        node.querySelectorAll && node.querySelectorAll("a[target]").forEach(patchAnchor)
        // Iframe
        if (node.tagName === "IFRAME") checkIframe(node)
        node.querySelectorAll && node.querySelectorAll("iframe").forEach(checkIframe)
      }
      // Attribute thay đổi trên anchor
      if (m.type === "attributes" && m.target.tagName === "A") patchAnchor(m.target)
    }
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["target", "href", "src"]
  })

})()