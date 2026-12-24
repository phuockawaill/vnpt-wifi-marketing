/* Trang trí Noel cho trang chào khách và trang quản trị; tự tắt khi hết ngày 02/01/2027 giờ Việt Nam. */
(function () {
  'use strict';
  var left = Date.parse('2027-01-03T00:00:00+07:00') - Date.now();
  if (left <= 0) return;
  var root = document.documentElement;
  var css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = '/static/noel.css';
  document.head.appendChild(css);
  root.classList.add('noel');

  var box = document.createElement('div');
  box.id = 'noel'; box.setAttribute('aria-hidden', 'true');
  var view = document.createElement('img');
  view.className = 'canh'; view.src = '/static/noel-canh.svg'; view.alt = '';
  var wish = document.createElement('p');
  wish.textContent = /^en/i.test(navigator.language || 'vi') && !document.getElementById('root') ? 'Merry Christmas and a Happy New Year 2027' : 'Chúc mừng Giáng sinh và Năm mới 2027';
  for (var n = 0; n < 24; n++) {
    var flake = document.createElement('i'), time = 9 + Math.random() * 10;
    flake.style.cssText = '--x:' + Math.random() * 100 + '%;--s:' + (4 + Math.random() * 6) + 'px;--t:' + time + 's;--d:-' + Math.random() * time + 's;--w:' + (Math.random() * 80 - 40) + 'px';
    box.appendChild(flake);
  }
  box.appendChild(view); box.appendChild(wish);
  function show() { document.body.appendChild(box); }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);

  // Trang đang mở qua thời điểm kết thúc cũng tự về giao diện thường. Trình duyệt không hẹn giờ quá 24 ngày.
  setTimeout(function () { root.classList.remove('noel'); box.remove(); css.remove(); }, Math.min(left, 2e9));
})();
