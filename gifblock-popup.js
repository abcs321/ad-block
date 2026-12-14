// Nút độc lập "Chặn GIF/video quảng cáo" (theo từng trang) — cùng kiểu hàng với
// "Chặn about:blank & chuyển hướng". Tự chèn vào popup, không phụ thuộc popup.js.
(async function () {
  const KEY = "gifBlockSites"
  const norm = h => (h || "").replace(/^www\./, "")

  // Host của tab đang mở
  let host = ""
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (tab && /^https?:/i.test(tab.url || "")) host = norm(new URL(tab.url).hostname)
  } catch (e) {}

  // ── Dựng giao diện ──
  const row = document.createElement("div")
  row.className = "quick-row"
  row.innerHTML = `
    <div class="quick-info">
      <span class="quick-title">🎞 Chặn GIF / video quảng cáo</span>
      <span id="gifStatus" style="font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
        <span id="gifStatusText"></span>
        <a id="gifListLink" href="#" style="color:#2563eb;text-decoration:none;margin-left:4px;"></a>
      </span>
    </div>
    <label class="switch">
      <input type="checkbox" id="gifToggle">
      <span class="slider"></span>
    </label>`

  const listBox = document.createElement("div")
  listBox.style.cssText =
    "display:none;background:white;border-radius:10px;margin:-4px 10px 10px;" +
    "padding:10px 12px;box-shadow:0 2px 10px rgba(0,0,0,0.08);"
  listBox.innerHTML = `
    <div class="section-label" style="margin:0 0 6px;">Các trang đã bật chặn GIF/video</div>
    <ul class="domain-list white" id="gifSiteList" style="margin-bottom:0;"></ul>`

  // Chèn ngay dưới hàng "Chặn about:blank"
  const anchor = document.querySelector(".quick-row") || document.querySelector(".stats")
  if (anchor && anchor.classList.contains("quick-row")) {
    anchor.after(row, listBox)
  } else if (anchor) {
    anchor.before(row, listBox)
  } else {
    document.body.append(row, listBox)
  }

  const toggle = row.querySelector("#gifToggle")
  const statusText = row.querySelector("#gifStatusText")
  const listLink = row.querySelector("#gifListLink")
  const ul = listBox.querySelector("#gifSiteList")

  // ── Dữ liệu ──
  async function load() {
    const d = await chrome.storage.local.get(KEY)
    return d[KEY] || []
  }
  async function save(list) {
    await chrome.storage.local.set({ [KEY]: list })
  }

  async function render() {
    const list = await load()
    const on = !!host && list.includes(host)

    toggle.disabled = !host
    toggle.checked = on

    if (!host) {
      statusText.textContent = "Không dùng được ở trang này"
      statusText.style.color = "#aaa"
    } else if (on) {
      statusText.textContent = "Đang bật trên " + host
      statusText.style.color = "#16a34a"
    } else {
      statusText.textContent = "Đang tắt trên " + host
      statusText.style.color = "#aaa"
    }

    listLink.textContent = list.length ? "· Danh sách (" + list.length + ")" : ""

    ul.textContent = ""
    if (!list.length) {
      listBox.style.display = "none"
      return
    }
    list.forEach(h => {
      const li = document.createElement("li")
      const span = document.createElement("span")
      span.textContent = h
      const rm = document.createElement("button")
      rm.className = "btn-remove"
      rm.textContent = "×"
      rm.title = "Tắt cho trang này"
      rm.addEventListener("click", async () => {
        await save((await load()).filter(x => x !== h))
      })
      li.append(span, rm)
      ul.append(li)
    })
  }

  toggle.addEventListener("change", async () => {
    if (!host) return
    const list = (await load()).filter(x => x !== host)
    if (toggle.checked) list.push(host)
    await save(list)
  })

  listLink.addEventListener("click", e => {
    e.preventDefault()
    listBox.style.display = listBox.style.display === "none" ? "block" : "none"
  })

  // Cập nhật giao diện mỗi khi danh sách thay đổi (kể cả khi xóa trong danh sách)
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[KEY]) render()
  })

  render()
})()
