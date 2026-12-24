/* Trang trí Noel cho trang chào khách và trang quản trị; tự tắt khi hết ngày 02/01/2027 giờ Việt Nam. */
(function () {
  'use strict';
  var left = Date.parse('2027-01-03T00:00:00+07:00') - Date.now();
  if (left <= 0) return;
  var root = document.documentElement;
  var css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = '/static/noel.css?v=2';
  document.head.appendChild(css);
  root.classList.add('noel');

  var box = document.createElement('div');
  box.id = 'noel'; box.setAttribute('aria-hidden', 'true');
  var view = document.createElement('img');
  view.className = 'canh'; view.src = '/static/noel-canh.svg'; view.alt = '';
  var wish = document.createElement('p');
  wish.textContent = /^en/i.test(navigator.language || 'vi') && !document.getElementById('root') ? 'Merry Christmas and a Happy New Year 2027' : 'Chúc mừng Giáng sinh và Năm mới 2027';
  var snow = document.createElement('div');
  snow.id = 'tuyet'; snow.setAttribute('aria-hidden', 'true');
  for (var n = 0, many = window.innerWidth < 760 ? 22 : 45; n < many; n++) {
    var flake = document.createElement('i'), time = 9 + Math.random() * 11;
    flake.style.cssText = '--x:' + Math.random() * 100 + '%;--s:' + (9 + Math.random() * 13) + 'px;--t:' + time + 's;--d:-' + Math.random() * time + 's;--w:' + (Math.random() * 120 - 60) + 'px;--r:' + (Math.random() * 360 - 180) + 'deg';
    snow.appendChild(flake);
  }
  box.appendChild(view); box.appendChild(wish);
  function show() { document.body.appendChild(box); document.body.appendChild(snow); }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);

  // Trang đang mở qua thời điểm kết thúc cũng tự về giao diện thường. Trình duyệt không hẹn giờ quá 24 ngày.
  setTimeout(function () { root.classList.remove('noel'); box.remove(); snow.remove(); css.remove(); }, Math.min(left, 2e9));
})();
