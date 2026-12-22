(function () {
  'use strict';
  var vi = !/^en/i.test(navigator.language || 'vi');
  var T = vi ? {
    loading: 'Đang mở cổng kết nối…', ready: 'Truy cập Internet miễn phí.', connect: 'Kết nối Internet', connecting: 'Đang kết nối…',
    done: 'Đã kết nối. Bạn có thể dùng Internet.', go: 'Tiếp tục', retry: 'Thử lại', reload: 'Tải lại trang',
    minutes: function (n) { return 'Mỗi lượt dùng được ' + n + ' phút.'; },
    failed: 'Chưa kết nối được. Hãy kiểm tra sóng WiFi rồi thử lại.', device: 'Thiết bị WiFi chưa phản hồi. Hãy thử lại.',
    expired: 'Phiên kết nối đã hết hạn.', unknown: 'Mạng WiFi này chưa được thiết lập. Hãy báo nhân viên tại địa điểm.',
    busy: 'Bạn thao tác quá nhanh. Hãy chờ một phút rồi thử lại.'
  } : {
    loading: 'Opening the WiFi portal…', ready: 'Free Internet access.', connect: 'Connect to the Internet', connecting: 'Connecting…',
    done: 'Connected. You can use the Internet now.', go: 'Continue', retry: 'Try again', reload: 'Reload page',
    minutes: function (n) { return 'Each session lasts ' + n + ' minutes.'; },
    failed: 'Could not connect. Check your WiFi signal and try again.', device: 'The WiFi device did not respond. Please try again.',
    expired: 'Your session has expired.', unknown: 'This WiFi network is not set up yet. Please tell the staff.',
    busy: 'Too many attempts. Please wait a minute and try again.'
  };
  document.documentElement.lang = vi ? 'vi' : 'en';
  var $ = function (id) { return document.getElementById(id); };
  var token;

  function say(text, error) { $('message').textContent = text; $('message').className = error ? 'error' : ''; }
  function button(label, action) {
    var b = $('connect');
    b.hidden = !action; b.disabled = false; b.textContent = label || ''; b.onclick = action;
  }
  function busy(on) { document.body.className = on ? 'busy' : ''; }
  function post(path, body) {
    return fetch('/portal/v1/sessions' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 204) return null;
      return r.json().then(function (d) { if (!r.ok) throw d; return d; });
    });
  }

  function start() {
    var query = {};
    new URLSearchParams(location.search).forEach(function (v, k) { query[k] = v; });
    say(T.loading); button(); busy(true);
    post('', { network_key: document.body.dataset.network, query: query }).then(function (s) {
      token = s.session_token;
      busy(false);
      $('title').textContent = document.title = s.location_name;
      $('note').textContent = T.minutes(s.duration_min);
      say(T.ready); button(T.connect, connect);
      post('/' + token + '/events', { type: 'impression', load_ms: performance.now() }).catch(function () {});
    }).catch(function (e) {
      busy(false);
      if (e.code === 'NETWORK_NOT_FOUND') return say(T.unknown, true);
      say(e.code === 'RATE_LIMITED' ? T.busy : T.failed, true); button(T.retry, start);
    });
  }

  function connect() {
    say(T.connecting); $('connect').disabled = true; busy(true);
    post('/' + token + '/auth', { method: 'click' }).then(function (r) {
      busy(false);
      if (r.mode === 'browser_post') return submit(r);
      say(T.done);
      if (!r.redirect_url) return button();
      button(T.go, function () { location.href = r.redirect_url; });
      setTimeout(function () { location.href = r.redirect_url; }, 1500);
    }).catch(function (e) {
      busy(false);
      if (e.code === 'SESSION_EXPIRED') { say(T.expired, true); return button(T.reload, start); }
      say(e.code === 'CONTROLLER_UNAVAILABLE' ? T.device : e.code === 'RATE_LIMITED' ? T.busy : T.failed, true);
      button(T.retry, connect);
    });
  }

  // Hãng đăng nhập bằng form: trình duyệt gửi tài khoản dùng một lần thẳng tới router.
  function submit(r) {
    var f = document.createElement('form');
    f.method = 'post'; f.action = r.post_url;
    Object.keys(r.fields).forEach(function (k) {
      var i = document.createElement('input');
      i.type = 'hidden'; i.name = k; i.value = r.fields[k]; f.appendChild(i);
    });
    document.body.appendChild(f);
    f.submit();
  }
  start();
})();
