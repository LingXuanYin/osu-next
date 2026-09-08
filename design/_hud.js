// 07 号票：把 `data-hud-counter[data-value]` 驱动的字符串渲染成 `.hud-digit` / `.hud-punct`
// 结构（自绘七段数码管，见 `_hud.css` 顶部大注释），避免四份 HTML 各自手写几十份逐段 markup——
// 那样既容易在四个模式之间抄漏、不利于"共用件保持一致"，改一处数字样式也要同步改四遍。
// 纯本地静态稿脚本，不代表运行期实现（运行期是 Svelte 组件树，这里只服务设计验收）。
(function () {
  var SEGMENTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  function makeDigitLayer(value, isWireframe) {
    var layer = document.createElement('span');
    layer.className = 'hud-digit-glyph' + (isWireframe ? ' is-wireframe' : '');
    if (!isWireframe) layer.setAttribute('data-v', value);
    SEGMENTS.forEach(function (seg) {
      var i = document.createElement('i');
      i.className = 'seg-' + seg;
      layer.appendChild(i);
    });
    return layer;
  }

  function makeGlyph(ch) {
    if (ch >= '0' && ch <= '9') {
      var wrap = document.createElement('span');
      wrap.className = 'hud-digit';
      // wireframe 幽灵层恒定点亮全部七段（对应官方 wireframesLookup 恒定返回 "wireframes"），
      // 前景层按 data-v 的真值表只点亮该数字实际用到的笔画。
      wrap.appendChild(makeDigitLayer(ch, true));
      wrap.appendChild(makeDigitLayer(ch, false));
      return wrap;
    }

    var p = document.createElement('span');
    if (ch === '.') {
      p.className = 'hud-punct is-dot';
    } else if (ch === '%') {
      p.className = 'hud-punct is-percent';
      var bar = document.createElement('span');
      bar.className = 'bar';
      p.appendChild(bar);
    } else if (ch === 'x' || ch === 'X') {
      p.className = 'hud-punct is-x';
    } else if (ch === ',') {
      p.className = 'hud-punct is-dot';
    }
    return p;
  }

  function renderCounter(root) {
    var value = root.getAttribute('data-value') || '';
    var host = root.querySelector('.hud-counter-numbers') || root;
    host.innerHTML = '';
    for (var i = 0; i < value.length; i++) {
      host.appendChild(makeGlyph(value[i]));
    }
  }

  function renderAll() {
    document.querySelectorAll('[data-hud-counter]').forEach(renderCounter);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderAll);
  } else {
    renderAll();
  }

  // 供截图脚本在状态切换（例如把 data-value 从 "1234567" 换成 "1234568" 演示 combo pop）后
  // 手动触发重渲染。
  window.renderHudCounters = renderAll;
})();
