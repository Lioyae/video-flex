export interface SiteSpec {
  id: string
  name: string
  allowedHosts: string[]
  buildUrl(query: string): string
  extractScript: string
}

export const siteSpecs: readonly SiteSpec[] = [
  {
    id: 'iqiyi',
    name: '爱奇艺',
    allowedHosts: ['iqiyi.com'],
    buildUrl: (q) => 'https://www.iqiyi.com/so/q_' + encodeURIComponent(q),
    extractScript: `(() => {
      try {
        const boxes = Array.from(document.querySelectorAll('.search-item-box'))
        const expand = document.querySelector('.search-item-box .episode-container .search-episode-item.ellipsis span')
        if (expand && !expand.closest('a') && !document.body.dataset.vfExpanded) {
          document.body.dataset.vfExpanded = '1'
          expand.click()
          return {ready:false,cards:[]}
        }
        const cards = []
        const hrefPref = /\\/v_[\\w-]+\\.html|redirect\\.html|qq\\.com|mgtv\\.com|bilibili\\.com|youku\\.com|cctv\\.com|sohu\\.com/i
        for (const box of boxes) {
          if (box.classList.contains('no-hover')) continue
          const isOutside = !!box.querySelector('.outside')
          const play =
            box.querySelector('.outside a[href], .search-button-play-box a[href], .image-zone a[href]')
              ?.href || ''
          const hasAlbumId = /[?&]album_id=[^&]+/.test(play)
          if (!isOutside && !hasAlbumId) continue
          const titleEls = Array.from(box.querySelectorAll('.content-zone a, h3 a, [class*="title"] a'))
          const title = titleEls.map((el) => (el.innerText || el.getAttribute('title') || '').trim()).find(Boolean) || ''
          const episodes = Array.from(
            box.querySelectorAll('.episode-container a[href], .search-episode-content a[href]')
          ).map((a) => ({
            label: (a.innerText || a.getAttribute('title') || '').trim(),
            href: a.href || ''
          }))
          const fallbackLinks = Array.from(
            box.querySelectorAll('.outside a[href], .search-button-play-box a[href], .image-zone a[href], .content-zone a[href]')
          ).map((a) => a.href || '').filter(Boolean)
          const href = fallbackLinks.find((h) => hrefPref.test(h)) || fallbackLinks[0] || ''
          const imgEl = box.querySelector('.image-zone img, img')
          const cover = imgEl?.getAttribute('data-src') || imgEl?.currentSrc || imgEl?.getAttribute('src') || ''
          if (title) cards.push({ title, href, cover, episodes })
        }
        const text = document.body?.innerText || ''
        const empty = document.readyState === 'complete' && /未找到|没有找到|暂无相关/.test(text)
        return { ready: boxes.length > 0 || empty, cards }
      } catch {
        return { ready: false, cards: [] }
      }
    })()`
  },
  {
    id: 'mgtv',
    name: '芒果TV',
    allowedHosts: ['mgtv.com'],
    buildUrl: (q) => 'https://so.mgtv.com/so?k=' + encodeURIComponent(q),
    extractScript: `(() => {
      try {
        const cards = []
        let pending = false
        const control = /^(全部|展开更多)$/
        for (const card of document.querySelectorAll('.m-search-serial, .m-search-movie, .m-search-program')) {
          const a = card.querySelector('.m-serach-title a[href]')
          if (!a) continue
          const links = Array.from(card.querySelectorAll('.u-unit a[href], .i-v a[href]'))
          // 标题和空选集会先出现，给页面约一秒填充链接，再允许回退到标题链接。
          if (!links.length && card.querySelector('.u-unit, .i-v')) {
            card.vfEmptyPolls = (card.vfEmptyPolls || 0) + 1
            if (card.vfEmptyPolls <= 3) {
              pending = true
              continue
            }
          }
          const more = links.find(ep =>
            ep.getAttribute('href') === 'javascript:;' && control.test(ep.textContent.trim()))
          if (more && !card.dataset.vfExpanded) {
            card.dataset.vfExpanded = '1'
            more.click()
            pending = true
            continue
          }
          let episodes = links
            .filter(ep => !control.test(ep.textContent.trim()))
            .map(ep => {
              const badge = ep.querySelector('.hitv-badge-content, .corner')?.textContent.trim()
              const label = (ep.querySelector('.txt-t1, span')?.textContent || ep.innerText || ep.title).trim()
              return { label: /^(预|预告)$/.test(badge) ? '预告' : label, href: ep.href }
            })
          // 每段 50 项。保留切换前的选集，前两段已覆盖搜索结果的 60 集上限。
          const tabs = Array.from(card.querySelectorAll('.m-episode-wrap .episode-item')).slice(0, 2)
          const index = tabs.findIndex(tab => tab.classList.contains('current'))
          if (index >= 0 && tabs.length > 1 && (episodes.length || card.vfPages)) {
            const pages = (card.vfPages ||= [])
            if (!pages[index]) {
              pages[index] = episodes
              const next = tabs.find((_, i) => !pages[i])
              if (next) {
                next.click()
                pending = true
                continue
              }
            }
            episodes = pages.flat()
          }
          const title = (a.innerText || a.getAttribute('title') || '').trim()
          const sourceHref = card.querySelector('.s-source a[href]')?.href || ''
          const href = /^https?:/i.test(a.href || '') ? a.href : sourceHref
          const imgEl = card.querySelector('img')
          const cover = imgEl?.getAttribute('data-src') || imgEl?.currentSrc || imgEl?.getAttribute('src') || ''
          if (title) cards.push({ title, href, cover, episodes })
        }
        if (pending) return { ready: false, cards: [] }
        const text = document.body?.innerText || ''
        const empty = document.readyState === 'complete' && /未找到|没有找到|暂无相关|暂无结果/.test(text)
        const onlyOtherCards =
          document.readyState === 'complete' &&
          !!document.querySelector('.m-search-video, .m-search-preview')
        return { ready: cards.length > 0 || empty || onlyOtherCards, cards }
      } catch {
        return { ready: false, cards: [] }
      }
    })()`
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    allowedHosts: ['bilibili.com'],
    buildUrl: (q) => 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(q),
    extractScript: `(() => {
      try {
        const cards = []
        for (const card of Array.from(document.querySelectorAll('.media-card'))) {
          const titleEl = card.querySelector('.media-card-content-head-title a')
          const title = (titleEl?.getAttribute('title') || titleEl?.innerText || '').trim()
          const href = titleEl?.href || ''
          const episodes = Array.from(
            card.querySelectorAll('.media-footer a[href*="/bangumi/play/ep"]')
          ).map((ep) => ({
            label: (ep.innerText || ep.getAttribute('title') || '').trim(),
            href: ep.href || ''
          }))
          const imgEl = card.querySelector('.media-card-image img, img')
          const cover = imgEl?.getAttribute('data-src') || imgEl?.currentSrc || imgEl?.getAttribute('src') || ''
          if (title) cards.push({ title, href, cover, episodes })
        }
        const text = document.body?.innerText || ''
        const empty = document.readyState === 'complete' && /今天真是寂寞如雪|没有相关数据/.test(text)
        const onlyUgc =
          document.readyState === 'complete' && !!document.querySelector('.bili-video-card')
        return { ready: cards.length > 0 || empty || onlyUgc, cards }
      } catch {
        return { ready: false, cards: [] }
      }
    })()`
  },
  {
    id: 'cctv',
    name: '央视网',
    allowedHosts: ['cctv.com'],
    buildUrl: (q) =>
      'https://search.cctv.com/search.php?qtext=' + encodeURIComponent(q) + '&type=video',
    extractScript: `(() => {
      try {
        const cards = []
        for (const a of Array.from(document.querySelectorAll('a[href*="link_p.php"]'))) {
          const title = (a.innerText || a.getAttribute('title') || '').trim()
          const box = a.closest('li, .outer, .tuwenjg, .tright, div')
          const imgEl = box?.querySelector('img')
          const cover =
            imgEl?.getAttribute('data-src') ||
            imgEl?.getAttribute('data-echo') ||
            imgEl?.getAttribute('data-original') ||
            imgEl?.getAttribute('src') ||
            imgEl?.currentSrc ||
            ''
          if (title.length > 2) cards.push({ title, href: a.href || '', cover })
        }
        const text = document.body?.innerText || ''
        const empty = document.readyState === 'complete' && /没有找到|抱歉/.test(text)
        return { ready: cards.length > 0 || empty, cards }
      } catch {
        return { ready: false, cards: [] }
      }
    })()`
  }
]
