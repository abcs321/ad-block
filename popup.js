document.querySelectorAll(".tab").forEach(tab => {
  tab.onclick = () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"))
    document.querySelectorAll(".tabContent").forEach(c => c.classList.remove("active"))
    tab.classList.add("active")
    document.getElementById(tab.dataset.tab).classList.add("active")
  }
})

chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === "WHITELIST_UPDATED") loadLists()
  if (msg.type === "AD_DOMAIN_AUTO_ADDED") {
    // Ghi nhận domain được tự động thêm
    chrome.storage.local.get("adAutoAddedDomains", data => {
      const arr = data.adAutoAddedDomains || []
      if (!arr.includes(msg.domain)) arr.push(msg.domain)
      chrome.storage.local.set({ adAutoAddedDomains: arr }, () => {
        loadAdBlockSettings()
        loadStats()
      })
    })
  }
})

function cleanDomain(val) {
  val = val.trim().toLowerCase()
  try { if (val.startsWith("http")) val = new URL(val).hostname } catch (e) {}
  return val.replace(/^www\./, "")
}

function shortenUrl(url) {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, "")
    const path = u.pathname
    if (path.length > 20) {
      return host + path.substring(0, 18) + "…"
    }
    return host + (path === "/" ? "" : path)
  } catch (e) {
    return url.length > 40 ? url.substring(0, 38) + "…" : url
  }
}

function addToList(domain, listType, callback) {
  chrome.storage.sync.get(["whitelist", "blacklist"], data => {
    let wl = data.whitelist || []
    let bl = data.blacklist || []
    if (listType === "white") {
      bl = bl.filter(d => d !== domain)
      if (!wl.includes(domain)) wl.push(domain)
    } else {
      wl = wl.filter(d => d !== domain)
      if (!bl.includes(domain)) bl.push(domain)
    }
    chrome.storage.sync.set({ whitelist: wl, blacklist: bl }, () => {
      loadLists()
      if (callback) callback()
    })
  })
}

function removeFromList(domain, listType, callback) {
  chrome.storage.sync.get(listType, data => {
    let list = data[listType] || []
    list = list.filter(d => d !== domain)
    chrome.storage.sync.set({ [listType]: list }, () => {
      loadLists()
      if (callback) callback()
    })
  })
}

function formatTimeAgo(time) {
  if (!time) return ""
  const diff = Date.now() - time
  const mins  = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days  = Math.floor(diff / 86400000)
  if (diff < 60000)   return "vừa xong"
  if (mins  < 60)     return `${mins} phút trước`
  if (hours < 24)     return `${hours} giờ trước`
  return `${days} ngày trước`
}

function loadStats() {
  chrome.storage.sync.get(["blockedCount", "whitelist", "blacklist"], syncData => {
  chrome.storage.local.get("blockedLog", localData => {
  const data = { ...syncData, blockedLog: localData.blockedLog || [] }
    const total = data.blockedCount || 0
    document.getElementById("totalCount").textContent = total

    const log = data.blockedLog || []
    const now = Date.now()
    document.getElementById("todayCount").textContent = log.filter(e => now - e.time < 86400000).length
    document.getElementById("weekCount").textContent  = log.filter(e => now - e.time < 604800000).length

    const wl = data.whitelist || []
    const bl = data.blacklist || []
    const ul = document.getElementById("blockedList")
    ul.innerHTML = ""

    if (log.length === 0) {
      ul.innerHTML = '<li class="empty-note" style="padding:6px 0;">Chưa có popup nào bị chặn</li>'
      return
    }

    // seen: domain → { url, time }
    const seen = new Map()
    log.slice().reverse().forEach(item => {
      const url  = item.url  || item
      const time = item.time || 0
      try {
        const domain = new URL(url).hostname.replace(/^www\./, "")
        if (!seen.has(domain)) seen.set(domain, { url, time })
      } catch (e) {
        if (!seen.has(url)) seen.set(url, { url, time })
      }
    })

    Array.from(seen.entries()).slice(0, 10).forEach(([domain, { url, time }]) => {
      const inWhite = wl.includes(domain)
      const inBlack = bl.includes(domain)
      const short   = shortenUrl(url)
      const timeAgo = formatTimeAgo(time)

      const li = document.createElement("li")
      li.innerHTML = `
        <div class="blocked-info">
          <div class="blocked-domain" title="${domain}">${domain}</div>
          <div class="blocked-full" title="${url}">${short}</div>
          <div class="blocked-time">${timeAgo}</div>
        </div>
        <div class="blocked-actions">
          <button class="btn-list visit" title="Truy cập (qua trang cảnh báo)">🔗</button>
          <button class="btn-list white ${inWhite ? "active" : ""}" title="${inWhite ? "Xoá khỏi danh sách trắng" : "Thêm vào danh sách trắng"}">✅</button>
          <button class="btn-list black ${inBlack ? "active" : ""}" title="${inBlack ? "Xoá khỏi danh sách đen" : "Thêm vào danh sách đen"}">🚫</button>
        </div>
      `

      li.querySelector(".btn-list.visit").onclick = () => {
        // Đảm bảo URL có protocol hợp lệ
        let safeUrl = url
        if (safeUrl && !safeUrl.startsWith("http://") && !safeUrl.startsWith("https://")) {
          safeUrl = "https://" + safeUrl.replace(/^\/\//, "")
        }
        chrome.tabs.create({ url: safeUrl })
      }
      li.querySelector(".btn-list.white").onclick = () => {
        if (inWhite) removeFromList(domain, "whitelist", loadStats)
        else addToList(domain, "white", loadStats)
      }
      li.querySelector(".btn-list.black").onclick = () => {
        if (inBlack) removeFromList(domain, "blacklist", loadStats)
        else addToList(domain, "black", loadStats)
      }

      ul.appendChild(li)
    })
  })
  })
}

function renderList(ulId, domains, storageKey) {
  const ul = document.getElementById(ulId)
  ul.innerHTML = ""
  if (domains.length === 0) {
    const li = document.createElement("li")
    li.className = "empty-note"
    li.textContent = "Danh sách trống"
    ul.appendChild(li)
    return
  }
  domains.forEach(domain => {
    const li = document.createElement("li")
    li.innerHTML = `<span>${domain}</span>`
    const btn = document.createElement("button")
    btn.className = "btn-remove"
    btn.textContent = "×"
    btn.title = "Xoá"
    btn.onclick = () => {
      chrome.storage.sync.get(storageKey, data => {
        const updated = (data[storageKey] || []).filter(d => d !== domain)
        chrome.storage.sync.set({ [storageKey]: updated }, loadLists)
      })
    }
    li.appendChild(btn)
    ul.appendChild(li)
  })
}

function loadLists() {
  chrome.storage.sync.get(["whitelist", "blacklist"], data => {
    renderList("whiteList", data.whitelist || [], "whitelist")
    renderList("blackList", data.blacklist || [], "blacklist")
  })
}

document.getElementById("addWhite").onclick = () => {
  const input = document.getElementById("whiteInput")
  const domain = cleanDomain(input.value)
  if (!domain) return
  chrome.storage.sync.get(["whitelist", "blacklist"], data => {
    let wl = data.whitelist || []
    const bl = data.blacklist || []
    if (bl.includes(domain)) {
      alert(`"${domain}" đang ở danh sách đen. Hãy xoá khỏi danh sách đen trước.`)
      return
    }
    if (!wl.includes(domain)) {
      wl.push(domain)
      chrome.storage.sync.set({ whitelist: wl }, loadLists)
    }
    input.value = ""
  })
}
document.getElementById("whiteInput").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("addWhite").click()
})

document.getElementById("addBlack").onclick = () => {
  const input = document.getElementById("blackInput")
  const domain = cleanDomain(input.value)
  if (!domain) return
  chrome.storage.sync.get(["whitelist", "blacklist"], data => {
    let bl = data.blacklist || []
    let wl = data.whitelist || []
    wl = wl.filter(d => d !== domain)
    if (!bl.includes(domain)) bl.push(domain)
    chrome.storage.sync.set({ blacklist: bl, whitelist: wl }, loadLists)
    input.value = ""
  })
}
document.getElementById("blackInput").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("addBlack").click()
})

const toggle = document.getElementById("toggleProtection")
const statusText = document.getElementById("status")

function checkEnabled() {
  chrome.storage.sync.get("enabled", data => {
    const on = data.enabled !== false
    toggle.checked = on
    statusText.textContent = on ? "Đang bảo vệ tất cả trang" : "Đã tắt — không chặn popup"
  })
}

toggle.addEventListener("change", () => {
  const on = toggle.checked
  chrome.storage.sync.set({ enabled: on })
  statusText.textContent = on ? "Đang bảo vệ tất cả trang" : "Đã tắt — không chặn popup"
})

const iconPreview   = document.getElementById("iconPreview")
const iconPickBtn   = document.getElementById("iconPickBtn")
const iconResetBtn  = document.getElementById("iconResetBtn")
const iconFileInput = document.getElementById("iconFileInput")
const headerIcon    = document.getElementById("headerIcon")

const DEFAULT_ICON  = "🛡"
const SAVE_SIZE     = 128
const MAX_FILE_MB   = 2

function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = e => {
      const img = new Image()
      img.onerror = reject
      img.onload = () => {
        const canvas = document.createElement("canvas")
        canvas.width  = SAVE_SIZE
        canvas.height = SAVE_SIZE
        const ctx = canvas.getContext("2d")

        const srcSize = Math.min(img.width, img.height)
        const srcX    = (img.width  - srcSize) / 2
        const srcY    = (img.height - srcSize) / 2

        ctx.imageSmoothingEnabled  = true
        ctx.imageSmoothingQuality  = "high"

        ctx.drawImage(img, srcX, srcY, srcSize, srcSize, 0, 0, SAVE_SIZE, SAVE_SIZE)
        resolve(canvas.toDataURL("image/png"))
      }
      img.src = e.target.result
    }
    reader.readAsDataURL(file)
  })
}

function applyIcon(dataUrl) {
  if (dataUrl) {
    headerIcon.innerHTML = `<img src="${dataUrl}" style="width:30px;height:30px;border-radius:6px;object-fit:cover;">`
    iconPreview.innerHTML = `<img src="${dataUrl}">`
    iconPickBtn.textContent = "📁 Đổi ảnh"
  } else {
    headerIcon.innerHTML = DEFAULT_ICON
    iconPreview.innerHTML = DEFAULT_ICON
    iconPickBtn.textContent = "📁 Chọn ảnh từ máy tính"
  }

  if (dataUrl) {
    const img = new Image()
    img.onload = () => {
      const imageData = {}
      ;[16, 32, 48, 128].forEach(size => {
        const c = document.createElement("canvas")
        c.width = c.height = size
        const ctx = c.getContext("2d")
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = "high"
        ctx.drawImage(img, 0, 0, size, size)
        imageData[size] = ctx.getImageData(0, 0, size, size)
      })
      chrome.action.setIcon({ imageData }).catch(() => {})
    }
    img.src = dataUrl
  } else {
    chrome.action.setIcon({
      path: { 16: "lol.png", 48: "lol.png", 128: "lol.png" }
    }).catch(() => {})
  }
}

function loadIcon() {
  chrome.storage.local.get("customIcon", data => {
    applyIcon(data.customIcon || null)
  })
}

iconPickBtn.onclick  = () => iconFileInput.click()
iconPreview.onclick  = () => iconFileInput.click()

iconFileInput.onchange = async () => {
  const file = iconFileInput.files[0]
  iconFileInput.value = ""
  if (!file) return

  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    alert(`Ảnh quá lớn! Vui lòng chọn ảnh nhỏ hơn ${MAX_FILE_MB}MB.`)
    return
  }

  iconPickBtn.textContent = "⏳ Đang xử lý..."
  iconPickBtn.disabled = true

  try {
    const resized = await resizeImage(file)
    chrome.storage.local.set({ customIcon: resized }, () => {
      applyIcon(resized)
    })
  } catch (err) {
    alert("Không thể đọc ảnh. Vui lòng thử file khác.")
    iconPickBtn.textContent = "📁 Chọn ảnh từ máy tính"
  } finally {
    iconPickBtn.disabled = false
  }
}

iconResetBtn.onclick = () => {
  chrome.storage.local.remove("customIcon", () => applyIcon(null))
}

loadIcon()

loadStats()
loadLists()
checkEnabled()

// ── Ad Blocker tab ─────────────────────────────────────────────
const adBlockToggle = document.getElementById("adBlockToggle")

function loadAdBlockSettings() {
  chrome.storage.sync.get(["adBlockEnabled", "adBlockDomains"], data => {
    adBlockToggle.checked = data.adBlockEnabled !== false
    const domains = data.adBlockDomains || []
    const ul = document.getElementById("adDomainList")
    ul.innerHTML = ""
    if (domains.length === 0) {
      const li = document.createElement("li")
      li.className = "empty-note"
      li.textContent = "Chưa có domain tùy chỉnh"
      ul.appendChild(li)
      return
    }
    // Lấy danh sách auto-added để hiển thị badge
    chrome.storage.local.get("adAutoAddedDomains", autoData => {
      const autoAdded = new Set(autoData.adAutoAddedDomains || [])
      domains.forEach(domain => {
        const li = document.createElement("li")
        li.style.cssText = "display:flex;align-items:center;justify-content:space-between;background:#fafafa;margin-bottom:5px;padding:6px 9px;border-radius:7px;font-size:12px;border-left:3px solid #ef4444;"
        const isAuto = autoAdded.has(domain)
        li.innerHTML = `
          <span style="flex:1;word-break:break-all;">
            ${domain}
            ${isAuto ? '<span style="font-size:9px;background:#fef3c7;color:#b45309;border-radius:3px;padding:1px 4px;margin-left:5px;font-weight:600;">TỰ ĐỘNG</span>' : ""}
          </span>
          <div style="display:flex;gap:4px;flex-shrink:0;">
            <button class="btn-wl" title="Cho vào danh sách trắng — không tự chặn lại" style="background:#dcfce7;border:1.5px solid #22c55e;border-radius:5px;cursor:pointer;font-size:11px;padding:2px 6px;color:#15803d;font-weight:600;white-space:nowrap;">✅ Trắng</button>
            <button class="btn-remove" title="Xoá" style="background:none;border:none;cursor:pointer;color:#ccc;font-size:15px;line-height:1;padding:0 0 0 4px;">×</button>
          </div>
        `
        // Nút xoá
        li.querySelector(".btn-remove").onclick = () => {
          chrome.storage.sync.get("adBlockDomains", d => {
            const updated = (d.adBlockDomains || []).filter(x => x !== domain)
            chrome.storage.sync.set({ adBlockDomains: updated }, () => {
              // Xoá khỏi auto-added nếu có
              chrome.storage.local.get("adAutoAddedDomains", ad => {
                const arr = (ad.adAutoAddedDomains || []).filter(x => x !== domain)
                chrome.storage.local.set({ adAutoAddedDomains: arr }, loadAdBlockSettings)
              })
              chrome.runtime.sendMessage({ type: "AD_BLOCK_TOGGLE" }).catch(() => {})
            })
          })
        }
        // Nút whitelist — đưa vào danh sách trắng và không auto-add lại
        li.querySelector(".btn-wl").onclick = () => {
          chrome.runtime.sendMessage({ type: "AD_AUTO_WHITELIST_ADD", domain }).catch(() => {})
          chrome.storage.sync.get("adBlockDomains", d => {
            const updated = (d.adBlockDomains || []).filter(x => x !== domain)
            chrome.storage.sync.set({ adBlockDomains: updated }, () => {
              chrome.storage.local.get("adAutoAddedDomains", ad => {
                const arr = (ad.adAutoAddedDomains || []).filter(x => x !== domain)
                chrome.storage.local.set({ adAutoAddedDomains: arr }, loadAdBlockSettings)
              })
              chrome.runtime.sendMessage({ type: "AD_BLOCK_TOGGLE" }).catch(() => {})
            })
          })
        }
        ul.appendChild(li)
      })
    })
  })
}

adBlockToggle.addEventListener("change", () => {
  chrome.storage.sync.set({ adBlockEnabled: adBlockToggle.checked })
  // Cập nhật dynamic rules
  chrome.runtime.sendMessage({ type: "AD_BLOCK_TOGGLE", enabled: adBlockToggle.checked }).catch(() => {})
})

document.getElementById("addAdDomain").onclick = () => {
  const input = document.getElementById("adDomainInput")
  const domain = cleanDomain(input.value)
  if (!domain) return
  chrome.storage.sync.get("adBlockDomains", data => {
    const domains = data.adBlockDomains || []
    if (!domains.includes(domain)) {
      domains.push(domain)
      chrome.storage.sync.set({ adBlockDomains: domains }, () => {
        loadAdBlockSettings()
        chrome.runtime.sendMessage({ type: "AD_DOMAIN_ADDED", domain }).catch(() => {})
      })
    }
    input.value = ""
  })
}

document.getElementById("adDomainInput").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("addAdDomain").click()
})

loadAdBlockSettings()


// ── Nút tránh phát hiện ────────────────────────────────────────
// Tắt ad blocker 1 giây để qua script kiểm tra của trang, sau đó bật lại
const stealthBtn       = document.getElementById("stealthBtn")
const stealthBtnText   = document.getElementById("stealthBtnText")
const stealthBtnIcon   = document.getElementById("stealthBtnIcon")
const stealthNote      = document.getElementById("stealthNote")
const stealthDone      = document.getElementById("stealthDone")
const stealthCountdown = document.getElementById("stealthCountdown")

const STEALTH_MS = 1000   // tổng thời gian tắt (ms)

stealthBtn.addEventListener("click", () => {
  if (stealthBtn.disabled) return

  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    const tabId = tabs[0]?.id
    if (!tabId) return

    // UI: bắt đầu countdown
    stealthBtn.disabled          = true
    stealthBtn.style.opacity     = "0.55"
    stealthBtn.style.cursor      = "not-allowed"
    stealthBtnIcon.textContent   = "⏳"
    stealthBtnText.textContent   = "Đang tắt tạm thời…"
    stealthNote.style.display    = "block"
    stealthDone.style.display    = "none"

    let remaining = STEALTH_MS / 1000
    stealthCountdown.textContent = remaining.toFixed(1)
    const tickInterval = setInterval(() => {
      remaining -= 0.1
      stealthCountdown.textContent = Math.max(0, remaining).toFixed(1)
    }, 100)

    // Gửi lệnh TẮT đến background + content script
    chrome.runtime.sendMessage({ type: "AD_STEALTH_START" }).catch(() => {})
    chrome.tabs.sendMessage(tabId, { type: "AD_STEALTH_START" }).catch(() => {})

    // Sau STEALTH_MS: bật lại
    setTimeout(() => {
      clearInterval(tickInterval)
      chrome.runtime.sendMessage({ type: "AD_STEALTH_END" }).catch(() => {})
      chrome.tabs.sendMessage(tabId, { type: "AD_STEALTH_END" }).catch(() => {})

      stealthNote.style.display    = "none"
      stealthDone.style.display    = "block"
      stealthBtnIcon.textContent   = "👻"
      stealthBtnText.textContent   = "Tránh phát hiện"
      stealthBtn.disabled          = false
      stealthBtn.style.opacity     = "1"
      stealthBtn.style.cursor      = "pointer"

      setTimeout(() => { stealthDone.style.display = "none" }, 2500)
    }, STEALTH_MS)
  })
})


// ── Tắt chặn quảng cáo trên trang hiện tại ───────────────────
const pauseBtn = document.getElementById("pauseSiteBtn")

function getCurrentHost(cb) {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    try {
      const host = new URL(tabs[0].url).hostname.replace(/^www\./, "")
      cb(host)
    } catch(e) { cb(null) }
  })
}

function loadPausedSites(cb) {
  chrome.storage.local.get("adPausedSites", data => {
    cb(data.adPausedSites || [])
  })
}

function updatePauseBtn(host, paused) {
  if (!host) { pauseBtn.style.display = "none"; return }
  if (paused) {
    pauseBtn.textContent        = "▶ Bật lại"
    pauseBtn.style.background   = "#fff3cd"
    pauseBtn.style.borderColor  = "#f59e0b"
    pauseBtn.style.color        = "#b45309"
  } else {
    pauseBtn.textContent        = "⏸ Trang này"
    pauseBtn.style.background   = "#f5f5f5"
    pauseBtn.style.borderColor  = "#ddd"
    pauseBtn.style.color        = "#666"
  }
}

function checkPauseState() {
  getCurrentHost(host => {
    if (!host) return
    chrome.storage.sync.get("blacklist", data => {
      const bl = data.blacklist || []
      const inBlacklist = bl.some(b => host === b || host.endsWith("." + b))
      if (inBlacklist) {
        // Domain trong blacklist → disable nút, không cho pause
        pauseBtn.disabled       = true
        pauseBtn.textContent    = "🚫 Trang đen"
        pauseBtn.style.opacity  = "0.4"
        pauseBtn.style.cursor   = "not-allowed"
        pauseBtn.title          = "Trang này trong danh sách đen — không thể tắt tạm thời"
        return
      }
      loadPausedSites(sites => {
        updatePauseBtn(host, sites.includes(host))
      })
    })
  })
}

pauseBtn.addEventListener("click", () => {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    const tab = tabs[0]
    if (!tab || !tab.url) return
    let host
    try { host = new URL(tab.url).hostname.replace(/^www\./, "") } catch (e) { return }

    loadPausedSites(sites => {
      const isPaused = sites.includes(host)
      const updated  = isPaused ? sites.filter(s => s !== host) : [...sites, host]

      chrome.storage.local.set({ adPausedSites: updated }, () => {
        updatePauseBtn(host, !isPaused)
        // Báo background cập nhật luật mạng, xong thì tải lại tab để áp dụng
        chrome.runtime.sendMessage(
          { type: "SITE_PAUSE_UPDATED", host, paused: !isPaused },
          () => {
            void chrome.runtime.lastError
            chrome.tabs.reload(tab.id)
          }
        )
      })
    })
  })
})

checkPauseState()


// ── Bật/tắt nhanh: chặn about:blank & chuyển hướng ────────────
const blankToggle = document.getElementById("blankToggle")
const blankStatus = document.getElementById("blankStatus")

function renderBlankToggle(on) {
  blankToggle.checked       = on
  blankStatus.textContent   = on ? "Đang bật" : "Đã tắt"
  blankStatus.classList.toggle("off", !on)
}

chrome.storage.sync.get("blankBlockEnabled", d => {
  renderBlankToggle(d.blankBlockEnabled !== false)
})

blankToggle.addEventListener("change", () => {
  const on = blankToggle.checked
  chrome.storage.sync.set({ blankBlockEnabled: on }, () => renderBlankToggle(on))
})
