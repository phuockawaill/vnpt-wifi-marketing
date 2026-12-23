(function () {
  'use strict';
  var view;
  addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || !e.data.document) return;
    if (view) view.stop();
    view = window.WifiRender(document.getElementById('creative'), e.data.document, {
      lang: 'vi', returning: false, policyUrl: 'about:blank', policyVersion: 0, onTrack: function () {},
      onAuth: function () { view.say('Xem trước: khách sẽ được kết nối tại đây.'); },
      onSocial: function () { view.say('Xem trước: khách sẽ được chuyển sang trang đăng nhập.'); },
      onOtp: function () { return Promise.resolve({ preview: '123456', resend_s: 60 }); }
    });
  });
  parent.postMessage('ready', location.origin);
})();
