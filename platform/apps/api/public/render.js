/* Dựng trang quảng cáo từ các khối. Dùng chung cho cổng khách và phần xem trước ở trang quản trị.
   Chỉ dùng textContent và thuộc tính, không ghép HTML, nên nội dung người dùng nhập không chạy thành mã. */
window.WifiRender = function (root, doc, o) {
  'use strict';
  var vi = o.lang !== 'en';
  var T = vi ? {
    phone: 'Số điện thoại', code: 'Mã 6 số', confirm: 'Xác nhận và kết nối', resend: 'Gửi lại mã', resendIn: function (n) { return 'Gửi lại mã sau ' + n + ' giây'; },
    sent: 'Đã gửi mã tới số của bạn.', preview: function (c) { return 'Chế độ thử, không gửi tin nhắn thật. Mã của bạn: ' + c; }, voucher: 'Mã voucher',
    agree: 'Tôi đồng ý cho xử lý dữ liệu cá nhân theo ', policy: 'chính sách dữ liệu', marketing: 'Tôi muốn nhận thông tin ưu đãi (không bắt buộc)',
    purpose: 'Mục đích: ', gender: 'Giới tính', genders: { male: 'Nam', female: 'Nữ', other: 'Khác' }, choose: 'Chọn', birthday: 'Ngày sinh nhật (không bắt buộc)', day: 'Ngày', month: 'Tháng', wait: function (n) { return 'Kết nối được sau ' + n + ' giây'; },
    back: 'Chào mừng bạn quay lại', connect: 'Kết nối Internet', play: 'Phát video', needAgree: 'Hãy đánh dấu đồng ý trước khi tiếp tục.', ended: 'Đã kết thúc', d: 'ngày', social: function (n) { return 'Tiếp tục với ' + n; },
    own: 'Nội dung giới thiệu',
    pixel: function (n) { return 'Cho phép ' + n + ' ghi nhận tôi đã xem và bấm quảng cáo này. ' + n + ' sẽ nhận được địa chỉ IP và thông tin trình duyệt của tôi (không bắt buộc).'; }
  } : {
    phone: 'Phone number', code: '6-digit code', confirm: 'Confirm and connect', resend: 'Resend code', resendIn: function (n) { return 'Resend code in ' + n + ' seconds'; },
    sent: 'We sent a code to your phone.', preview: function (c) { return 'Test mode, no message was sent. Your code: ' + c; }, voucher: 'Voucher code',
    agree: 'I agree to the processing of my personal data under the ', policy: 'privacy policy', marketing: 'I want to receive offers (optional)',
    purpose: 'Purpose: ', gender: 'Gender', genders: { male: 'Male', female: 'Female', other: 'Other' }, choose: 'Choose', birthday: 'Birthday (optional)', day: 'Day', month: 'Month', wait: function (n) { return 'You can connect in ' + n + ' seconds'; },
    back: 'Welcome back', connect: 'Connect to the Internet', play: 'Play video', needAgree: 'Please tick the agreement box first.', ended: 'Ended', d: 'days', social: function (n) { return 'Continue with ' + n; },
    own: 'Introduction',
    pixel: function (n) { return 'Allow ' + n + ' to record that I viewed and clicked this ad. ' + n + ' will receive my IP address and browser details (optional).'; }
  };
  var PERSONAL = ['survey', 'otp', 'social'], PROVIDER = { google: 'Google', facebook: 'Facebook', zalo: 'Zalo' };
  var SIZE = { s: '14px', m: '17px', l: '23px', xl: '31px' };
  var timers = [], buttons = [], gates = [], stops = [], seq = 0, wait = 0, working = false, plain, covered = false, next;

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) { if (k in e) e[k] = props[k]; else e.setAttribute(k, props[k]); });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function button(label, go) {
    var b = el('button', { type: go ? 'button' : 'submit', textContent: label });
    if (go) b.onclick = go;
    buttons.push(b);
    return b;
  }
  function picture(id, alt, eager) {
    var m = '/media/' + id + '/';
    return el('img', { srcset: m + '480 480w, ' + m + '960 960w, ' + m + '1600 1600w', sizes: '(max-width: 480px) 100vw, 480px', src: m + '960', alt: alt || '', loading: eager ? 'eager' : 'lazy' });
  }
  function field(label, input, required) {
    input.id = 'f' + (++seq);
    if (required) input.required = true;
    return el('div', { className: 'field' }, [el('label', { htmlFor: input.id, textContent: label }), input]);
  }
  // Chỉ hỏi ngày và tháng. Chọn thiếu một ô thì coi như không trả lời.
  function birthday(label, required) {
    function pick(name, max) {
      var s = el('select', { required: !!required }, [el('option', { value: '', textContent: name })]);
      for (var i = 1; i <= max; i++) s.appendChild(el('option', { value: String(i), textContent: String(i) }));
      s.setAttribute('aria-label', name);
      return s;
    }
    var d = pick(T.day, 31), m = pick(T.month, 12);
    return { node: el('fieldset', { className: 'birthday' }, [el('legend', { textContent: label }), el('div', {}, [d, m])]), value: function () { return d.value && m.value ? d.value + '/' + m.value : ''; } };
  }
  // Ô đồng ý không bao giờ đánh dấu sẵn (FR-GA-08).
  function agreement(purpose) {
    var yes = el('input', { type: 'checkbox', required: true }), more = el('input', { type: 'checkbox' });
    yes.oninvalid = function () { yes.setCustomValidity(T.needAgree); };
    yes.onchange = function () { yes.setCustomValidity(''); };
    return {
      node: el('div', { className: 'agree' }, [
        el('p', { textContent: T.purpose + purpose }),
        el('label', {}, [yes, el('span', {}, [T.agree, el('a', { href: o.policyUrl, target: '_blank', rel: 'noopener', textContent: T.policy }), '.'])]),
        el('label', {}, [more, el('span', { textContent: T.marketing })])
      ]),
      value: function () { return { policy_version: o.policyVersion, marketing: more.checked }; }
    };
  }
  function form(kids, submit) {
    var f = el('form', {}, kids);
    f.onsubmit = function (e) { e.preventDefault(); submit(); };
    return f;
  }

  var MAKE = {
    image: function (b, i) {
      var p = picture(b.asset_id, b.alt, i < 2);
      if (b.width < 100) { p.style.width = b.width + '%'; p.style.display = 'inline-block'; }
      return p;
    },
    slides: function (b) {
      var box = el('div', { className: 'slides' }, b.asset_ids.map(function (id, i) { return picture(id, '', i === 0); })), at = 0;
      box.children[0].className = 'on';
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) timers.push(setInterval(function () {
        box.children[at].className = ''; at = (at + 1) % box.children.length; box.children[at].className = 'on';
      }, b.seconds * 1000));
      return box;
    },
    text: function (b) { return el('p', { className: 'text', textContent: b.text, style: 'font-weight:' + (b.bold ? 700 : 400) }); },
    video: function (b) {
      var v = el('video', { src: '/media/' + b.asset_id + '/video', muted: true, autoplay: true, controls: true, preload: 'auto' });
      v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
      if (b.poster_id) v.poster = '/media/' + b.poster_id + '/960';
      v.onended = function () { o.onTrack('video_complete'); };
      return v;
    },
    countdown: function (b) {
      var out = el('strong'), end = Date.parse(b.until);
      function tick() {
        var s = Math.max(0, Math.floor((end - Date.now()) / 1000)), two = function (n) { return (n < 10 ? '0' : '') + n; };
        out.textContent = s ? (s >= 86400 ? Math.floor(s / 86400) + ' ' + T.d + ' ' : '') + two(Math.floor(s / 3600) % 24) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60) : T.ended;
      }
      tick(); timers.push(setInterval(tick, 1000));
      return el('div', { className: 'countdown' }, [b.text && el('span', { textContent: b.text }), out]);
    },
    // Mã đơn vị tự viết chạy trong khung cách ly. Trang này chỉ nhận từ khung: chiều cao, lượt bấm kết nối, liên kết cần mở.
    code: function (b) {
      var f = el('iframe', { title: T.own }), height = Math.round(whole ? Math.max(320, window.innerHeight - 96) : window.innerHeight * .7), step = 0, same = 0;
      f.setAttribute('sandbox', 'allow-scripts'); f.src = '/static/code.html'; f.style.height = height + 'px';
      function on(e) {
        var m = e.data;
        if (e.source !== f.contentWindow || !m) return;
        if (m.wifi === 'ready') f.contentWindow.postMessage({ html: b.html, css: b.css, js: b.js, accent: doc.accent, text: b.color || doc.text, lang: vi ? 'vi' : 'en', returning: o.returning, place: o.place }, '*');
        else if (m.wifi === 'size' && typeof m.height === 'number') {
          covered = m.connect === true; gate();
          var h = Math.max(1, Math.min(6000, m.height));
          // Trang cao hơn khung một đoạn cố định thì mỗi lần nới lại cao thêm: dừng lại sau vài lần.
          same = h - height === step ? same + 1 : 0; step = h - height;
          if (step && same < 3) { height = h; f.style.height = h + 'px'; }
        } else if ((m.wifi === 'connect' || m.wifi === 'open') && (!navigator.userActivation || navigator.userActivation.isActive)) {
          if (m.wifi === 'connect') press();
          else if (/^https?:\/\//i.test(m.url)) { o.onTrack('link_click'); window.open(m.url, '_blank', 'noopener'); }
        }
      }
      window.addEventListener('message', on);
      stops.push(function () { window.removeEventListener('message', on); });
      return f;
    },
    link: function (b) {
      return el('a', { className: 'link', href: b.url, target: '_blank', rel: 'noopener', textContent: b.label, onclick: function () { o.onTrack('link_click'); } });
    },
    connect: function (b) {
      var go = button(b.label, function () { o.onAuth({ method: 'click' }); });
      // Có cách kết nối khác thì nút này là lựa chọn phụ.
      if (doc.blocks.some(function (x) { return AUTH.indexOf(x.type) > 0; })) go.className = 'plain wide';
      return go;
    },
    survey: function (b) {
      var read = [], ok = agreement(b.purpose), qs = b.questions.map(function (q) {
        if (q.type === 'single' || q.type === 'multi') {
          var name = 'q' + (++seq), inputs = q.options.map(function (x) { return el('input', { type: q.type === 'single' ? 'radio' : 'checkbox', name: name, value: x, required: q.type === 'single' && q.required }); });
          read.push(function (a) {
            var v = inputs.filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
            if (v.length) a[q.key] = q.type === 'single' ? v[0] : v;
          });
          return el('fieldset', {}, [el('legend', { textContent: q.label })].concat(inputs.map(function (i) { return el('label', {}, [i, el('span', { textContent: i.value })]); })));
        }
        if (q.field === 'birthday') {
          var born = birthday(q.label, q.required);
          read.push(function (a) { if (born.value()) a[q.key] = born.value(); });
          return born.node;
        }
        var kind = q.field === 'email' ? 'email' : q.type === 'number' || q.field === 'birth_year' ? 'number' : 'text';
        var input = el('input', { type: kind, maxLength: 500 });
        if (kind === 'number') input.setAttribute('inputmode', 'numeric');
        read.push(function (a) { if (input.value) a[q.key] = kind === 'number' ? Number(input.value) : input.value; });
        return field(q.label, input, q.required);
      });
      if (b.ask_gender) {
        var g = el('select', {}, [el('option', { value: '', textContent: T.choose })].concat(Object.keys(T.genders).map(function (k) { return el('option', { value: k, textContent: T.genders[k] }); })));
        read.push(function (a) { if (g.value) a.gender = g.value; });
        qs.push(field(T.gender, g, false));
      }
      return form([b.title && el('h2', { textContent: b.title })].concat(qs, [ok.node, button(b.label)]), function () {
        var a = {};
        read.forEach(function (r) { r(a); });
        o.onAuth({ method: 'survey', answers: a, consent: ok.value() });
      });
    },
    otp: function (b) {
      var phone = el('input', { type: 'tel', autocomplete: 'tel' }), code = el('input', { type: 'text', autocomplete: 'one-time-code', maxLength: 6, pattern: '[0-9]{6}' });
      code.setAttribute('inputmode', 'numeric');
      var ok = agreement(b.purpose), born = b.ask_birthday && birthday(T.birthday), info = el('p', { className: 'soft' }), again = el('button', { type: 'button', className: 'plain' }), left;
      function send() {
        o.onOtp(phone.value).then(function (r) {
          if (!r) return;
          first.hidden = true; second.hidden = false;
          info.textContent = r.preview ? T.preview(r.preview) : T.sent;
          code.focus(); left = r.resend_s; again.disabled = true;
          var t = setInterval(function () {
            again.textContent = --left > 0 ? T.resendIn(left) : T.resend;
            if (left <= 0) { again.disabled = false; clearInterval(t); }
          }, 1000);
          again.textContent = T.resendIn(left); timers.push(t);
        });
      }
      again.onclick = send;
      var first = form([field(T.phone, phone, true), born && born.node, ok.node, button(b.label)], send);
      var second = form([info, field(T.code, code, true), button(T.confirm), again], function () { o.onAuth({ method: 'otp', phone: phone.value, code: code.value, birthday: born ? born.value() : '', consent: ok.value() }); });
      second.hidden = true;
      return el('div', {}, [first, second]);
    },
    social: function (b) {
      var ok = agreement(b.purpose), chosen = b.providers[0];
      return form([ok.node].concat(b.providers.map(function (p) {
        var go = button(T.social(PROVIDER[p]));
        go.onclick = function () { chosen = p; };
        return go;
      })), function () { o.onSocial(chosen, ok.value()); });
    },
    voucher: function (b) {
      var code = el('input', { type: 'text', autocomplete: 'off', maxLength: 30 });
      code.setAttribute('autocapitalize', 'characters');
      return form([field(T.voucher, code, true), button(b.label)], function () { o.onAuth({ method: 'voucher', code: code.value }); });
    }
  };
  var AUTH = ['connect', 'survey', 'otp', 'social', 'voucher'];

  function gate() { gates.forEach(function (g) { g.hidden = wait > 0 || (covered && g === plain); }); }
  // Nút kết nối nằm trong mã tự viết. Trang chỉ nhận khảo sát, OTP… thì đưa khách tới chỗ đó.
  function press() {
    if (working || wait > 0) return;
    if (next) return next();
    if (plain || o.returning) return o.onAuth({ method: 'click' });
    if (gates[0]) gates[0].scrollIntoView({ block: 'center' });
  }

  root.textContent = '';
  root.style.setProperty('--accent', doc.accent);
  root.style.color = doc.text;
  document.body.style.background = doc.background;
  // Trang chỉ có mã tự viết: mã dùng gần hết màn hình, chừa chỗ cho dòng chính sách ở cuối.
  var whole = doc.blocks.some(function (b) { return b.type === 'code'; }) && doc.blocks.every(function (b) { return b.type === 'code' || b.type === 'connect'; });
  document.body.style.padding = whole ? '0 24px 20px' : ''; document.body.style.alignContent = whole ? 'start' : '';
  var blocks = doc.blocks, welcomed = false;
  // Khách quen không phải nhập lại: khối khảo sát, OTP, mạng xã hội đổi thành nút kết nối.
  if (o.returning) blocks = blocks.filter(function (b) {
    return !(b.type === 'connect' && doc.blocks.some(function (x) { return PERSONAL.indexOf(x.type) >= 0; }));
  });
  blocks.forEach(function (b, i) {
    var again = o.returning && PERSONAL.indexOf(b.type) >= 0;
    if (again && welcomed) return;
    if (again) welcomed = true;
    var node = again ? el('div', {}, [el('p', { textContent: T.back }), button(T.connect, function () { o.onAuth({ method: 'click' }); })]) : MAKE[b.type](b, i);
    var box = el('div', { className: 'block ' + b.type }, [node]);
    box.style.textAlign = b.align; box.style.fontSize = SIZE[b.size]; box.style.marginBottom = b.space + 'px';
    if (b.color) box.style.color = b.color;
    if (b.type === 'video') wait = b.wait_s;
    if (AUTH.indexOf(b.type) >= 0) gates.push(box);
    if (b.type === 'connect') plain = box;
    root.appendChild(box);
  });
  // Cổng bỏ khối vì kênh tắt mà không còn cách nào khác: luôn có nút kết nối.
  if (!gates.length) { var last = el('div', { className: 'block' }, [button(T.connect, function () { o.onAuth({ method: 'click' }); })]); gates.push(last); plain = last; root.appendChild(last); }
  var message = el('p', { id: 'ad-message', role: 'status' });
  message.setAttribute('aria-live', 'polite');
  root.insertBefore(message, gates[0]);
  // Chỉ đánh dấu sẵn khi chính khách đã cho phép trước đó; bỏ dấu là rút lại.
  if (o.pixel) {
    var allow = el('input', { type: 'checkbox', checked: !!o.pixel.urls });
    allow.onchange = function () {
      var want = allow.checked;
      allow.disabled = true;
      o.onPixel(want).then(function () { allow.disabled = false; }, function () { allow.disabled = false; allow.checked = !want; });
    };
    root.insertBefore(el('div', { className: 'agree pixel' }, [el('label', {}, [allow, el('span', { textContent: T.pixel(o.pixel.partner) })])]), message);
  }
  if (wait) {
    gate();
    var note = el('p', { className: 'soft', textContent: T.wait(wait) });
    root.insertBefore(note, message);
    var t = setInterval(function () {
      if (--wait > 0) { note.textContent = T.wait(wait); return; }
      clearInterval(t); note.remove(); gate();
    }, 1000);
    timers.push(t);
  }
  return {
    say: function (text, error) { message.textContent = text; message.className = error ? 'error' : ''; if (text) message.scrollIntoView({ block: 'nearest' }); },
    busy: function (on) { working = on; buttons.forEach(function (b) { b.disabled = on; }); },
    finish: function (label, go) {
      gates.forEach(function (g) { g.remove(); });
      next = go || function () {};
      if (go) root.insertBefore(el('div', { className: 'block' }, [button(label, go)]), message.nextSibling);
    },
    stop: function () { timers.forEach(clearInterval); stops.forEach(function (f) { f(); }); }
  };
};
