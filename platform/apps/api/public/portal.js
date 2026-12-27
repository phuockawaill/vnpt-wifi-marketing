(function () {
  'use strict';
  var vi = !/^en/i.test(navigator.language || 'vi');
  var T = vi ? {
    loading: 'Đang mở cổng kết nối…', ready: 'Truy cập Internet miễn phí.', connect: 'Kết nối Internet', connecting: 'Đang kết nối…', leaving: 'Đang mở trang đăng nhập…', noLogin: 'Chưa đăng nhập được. Hãy thử lại hoặc chọn cách kết nối khác.', sending: 'Đang gửi mã…',
    done: 'Đã kết nối. Bạn có thể dùng Internet.', go: 'Tiếp tục', retry: 'Thử lại', reload: 'Tải lại trang', privacy: 'Chính sách và dữ liệu của bạn',
    minutes: function (n) { return 'Mỗi lượt dùng được ' + n + ' phút.'; },
    failed: 'Chưa kết nối được. Hãy kiểm tra sóng WiFi rồi thử lại.', device: 'Thiết bị WiFi chưa phản hồi. Hãy thử lại.',
    expired: 'Phiên kết nối đã hết hạn.', unknown: 'Mạng WiFi này chưa được thiết lập. Hãy báo nhân viên tại địa điểm.',
    busy: 'Bạn thao tác quá nhanh. Hãy chờ một phút rồi thử lại.', codes: {}
  } : {
    loading: 'Opening the WiFi portal…', ready: 'Free Internet access.', connect: 'Connect to the Internet', connecting: 'Connecting…', leaving: 'Opening the sign-in page…', noLogin: 'Sign-in did not finish. Try again or connect another way.', sending: 'Sending the code…',
    done: 'Connected. You can use the Internet now.', go: 'Continue', retry: 'Try again', reload: 'Reload page', privacy: 'Privacy policy and your data',
    minutes: function (n) { return 'Each session lasts ' + n + ' minutes.'; },
    failed: 'Could not connect. Check your WiFi signal and try again.', device: 'The WiFi device did not respond. Please try again.',
    expired: 'Your session has expired.', unknown: 'This WiFi network is not set up yet. Please tell the staff.',
    busy: 'Too many attempts. Please wait a minute and try again.',
    codes: {
      PHONE_INVALID: 'This phone number is not valid.', OTP_INVALID: 'The code is not correct.', OTP_EXPIRED: 'The code has expired. Please request a new one.',
      OTP_RATE_LIMITED: 'Too many codes requested. Please try later or connect another way.', OTP_TOO_SOON: 'A code was just sent. Please wait 60 seconds.',
      OTP_NOT_SENT: 'The code could not be sent. Please try again.', VOUCHER_INVALID: 'This voucher is not valid here.', VOUCHER_EXPIRED: 'This voucher has expired.',
      VOUCHER_DEVICE_LIMIT: 'This voucher has reached its device limit.', CONSENT_REQUIRED: 'Please accept the privacy policy first.', TOO_EARLY: 'Please wait a moment.',
      SOCIAL_EXPIRED: 'Your sign-in has expired. Please try again.', SURVEY_INVALID: 'Please check your answers.', CHANNEL_OFF: 'This option is not available now.'
    }
  };
  document.documentElement.lang = vi ? 'vi' : 'en';
  var $ = function (id) { return document.getElementById(id); };
  var token, ad, pixel, policy, asking = Promise.resolve();

  function say(text, error) {
    if (ad) return ad.say(text, error);
    $('message').textContent = text; $('message').className = error ? 'error' : '';
  }
  function button(label, action) {
    var b = $('connect');
    b.hidden = !action; b.disabled = false; b.textContent = label || ''; b.onclick = action;
  }
  function busy(on) { document.body.className = on ? 'busy' : ''; if (ad) ad.busy(on); }
  function post(path, body) {
    return fetch('/portal/v1/sessions' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 204) return null;
      return r.json().then(function (d) { if (!r.ok) throw d; return d; });
    });
  }
  function track(type, more) {
    var body = more || {};
    body.type = type;
    post('/' + token + '/events', body).catch(function () {});
  }
  // Pixel của đối tác: chỉ chạy khi máy chủ đã trả địa chỉ, tức là khách đã cho phép.
  function fire(url, again) {
    var stop = window.AbortController && new AbortController();
    var done = fetch(url.replace(/\{ts\}/g, Date.now()), { mode: 'no-cors', credentials: 'include', keepalive: true, cache: 'no-store', referrerPolicy: 'no-referrer', signal: stop ? stop.signal : undefined })
      .catch(function (e) {
        if (!again) throw e;
        return new Promise(function (r) { setTimeout(r, 1000); }).then(function () { return fire(url).done; });
      });
    return { done: done, stop: function () { if (stop) stop.abort(); } };
  }
  // Trước khi có mạng, lần gọi này chỉ tới nơi nếu thiết bị WiFi cho qua tên miền của đối tác.
  function pixelSeen() {
    var p = pixel;
    if (!p || !p.impression || p.sent) return;
    p.call = fire(p.impression);
    p.call.done.then(function () { p.sent = true; }, function () {});
  }
  function pixelLeft() { return pixel && { impression: pixel.sent ? '' : pixel.impression, click: pixel.click }; }
  function pixelConnected(left) {
    if (!left) return;
    if (pixel && pixel.call && !pixel.sent) pixel.call.stop();
    pixel = null;
    [left.impression, left.click].forEach(function (u) { if (u) fire(u, true).done.catch(function () {}); });
  }
  function askPixel(agree) {
    var work = post('/' + token + '/pixel', { agree: agree, policy_version: policy }).then(function (r) { if (pixel && pixel.call && !agree) pixel.call.stop(); pixel = r.urls; pixelSeen(); });
    asking = work.catch(function () {});
    return work;
  }
  // Khách vừa đánh dấu xong đã bấm kết nối: chờ câu trả lời một chút rồi mới rời trang.
  function answered() { return Promise.race([asking, new Promise(function (r) { setTimeout(r, 1500); })]); }
  function explain(e) {
    if (e.code === 'CONTROLLER_UNAVAILABLE') return T.device;
    if (e.code === 'RATE_LIMITED') return T.busy;
    if (T.codes[e.code]) return T.codes[e.code];
    // Lỗi nghiệp vụ đã có câu tiếng Việt từ máy chủ.
    return vi && e.status >= 400 && e.status < 500 && e.title ? e.title : T.failed;
  }

  function start(notice) {
    var query = {};
    new URLSearchParams(location.search).forEach(function (v, k) { query[k] = v; });
    if (ad) { ad.stop(); ad = null; }
    $('creative').hidden = true; $('plain').hidden = false;
    say(T.loading); button(); busy(true);
    post('', { network_key: document.body.dataset.network, query: query }).then(function (s) {
      token = s.session_token; policy = s.policy_version; pixel = s.pixel && s.pixel.urls;
      busy(false);
      document.title = s.location_name;
      var privacy = location.pathname.replace(/\/$/, '') + '/privacy';
      if (s.creative) {
        $('plain').hidden = true; $('creative').hidden = false;
        ad = window.WifiRender($('creative'), s.creative, {
          lang: vi ? 'vi' : 'en', returning: s.returning, place: s.location_name, policyUrl: privacy, policyVersion: s.policy_version, onAuth: connect, onTrack: track, onOtp: otp, onSocial: social, pixel: s.pixel, onPixel: askPixel
        });
      } else {
        $('title').textContent = s.location_name;
        say(T.ready); button(T.connect, function () { connect({ method: 'click' }); });
      }
      var foot = document.querySelector('footer');
      foot.hidden = false; foot.textContent = T.minutes(s.duration_min) + ' ';
      if (s.policy_version) {
        var a = document.createElement('a');
        a.href = privacy; a.textContent = T.privacy; foot.appendChild(a);
      }
      if (typeof notice === 'string') say(notice, true);
      track('impression', { load_ms: performance.now() });
      pixelSeen();
    }).catch(function (e) {
      busy(false);
      if (e.code === 'NETWORK_NOT_FOUND') return say(T.unknown, true);
      say(e.code === 'RATE_LIMITED' ? T.busy : T.failed, true); button(T.retry, function () { start(); });
    });
  }

  function otp(phone) {
    say(T.sending); busy(true);
    return post('/' + token + '/otp', { phone: phone }).then(function (r) { busy(false); say(''); return r; }, function (e) { busy(false); fail(e); return null; });
  }
  function social(provider, consent) {
    say(T.leaving); busy(true);
    post('/' + token + '/social', { provider: provider, consent: consent }).then(function (r) { return answered().then(function () { return r; }); }).then(function (r) {
      save({ token: token, again: location.search, pixel: pixelLeft() });
      location.href = r.url;
    }).catch(function (e) { busy(false); fail(e); });
  }
  function fail(e, again) {
    if (e.code === 'SESSION_EXPIRED') {
      say(T.expired, true);
      return ad ? ad.finish(T.reload, function () { start(); }) : button(T.reload, function () { start(); });
    }
    say(explain(e), true);
    if (e.session_token) {
      token = e.session_token; // đã xác thực xong, chỉ cần thử mở mạng lại
      var once = function () { connect({ method: 'click' }); };
      return ad ? ad.finish(T.retry, once) : button(T.retry, once);
    }
    if (!ad) button(T.retry, again);
  }
  function connect(body, again) {
    say(T.connecting); if (!ad) $('connect').disabled = true; busy(true);
    post('/' + token + '/auth', body).then(function (r) { return answered().then(function () { return r; }); }).then(function (r) {
      busy(false);
      // Trang này sẽ được mở lại sau khi thiết bị trả lời, nên nhớ nơi cần tới.
      if (r.mode === 'browser_get') { save({ go: r.redirect_url, again: location.search, pixel: pixelLeft() }); location.href = r.url; return; }
      if (r.mode === 'browser_post') save({ go: r.redirect_url, again: location.search });
      pixelConnected(pixelLeft());
      if (r.mode === 'browser_post') return submit(r);
      say(T.done);
      var go = r.redirect_url && function () { location.href = r.redirect_url; };
      if (ad) ad.finish(T.go, go); else button(go && T.go, go);
      if (go) setTimeout(go, 1500);
    }).catch(function (e) { busy(false); fail(e, again || function () { connect(body); }); });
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
  function save(v) { try { sessionStorage.setItem('wifi', JSON.stringify(v)); } catch (e) { /* chế độ riêng tư */ } }
  function saved() { try { return JSON.parse(sessionStorage.getItem('wifi')) || {}; } catch (e) { return {}; } }
  // Vừa từ trang đăng nhập mạng xã hội quay lại: dùng tiếp phiên đang dở, và trả lại tham số của thiết bị WiFi trên địa chỉ.
  var state = new URLSearchParams(location.search).get('wifi'), ticket = /^#social=(.+)$/.exec(location.hash);
  if (ticket) {
    var before = saved();
    history.replaceState(null, '', location.pathname + (before.again || ''));
    if (ticket[1] === 'failed' || !before.token) start(T.noLogin);
    else { token = before.token; pixel = before.pixel; connect({ method: 'social', ticket: ticket[1] }, function () { start(T.noLogin); }); }
  } else if (state === 'connected') {
    say(T.done);
    var last = saved(), to = last.go;
    pixelConnected(last.pixel);
    save({ go: to });
    if (to) { button(T.go, function () { location.href = to; }); setTimeout(function () { location.href = to; }, 1500); }
  } else if (state === 'denied') {
    var query = saved().again;
    say(T.device, true);
    if (query) button(T.retry, function () { location.search = query; });
  } else start();
})();
