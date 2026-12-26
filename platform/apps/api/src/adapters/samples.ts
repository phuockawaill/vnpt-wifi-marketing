// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
/** Lượt chuyển hướng mẫu của từng hãng, đúng tham số mà thiết bị gửi, để chạy thử khi chưa có khách. */
export function sampleRedirect(vendor: string, mac: string, ap: string, ssid: string): Record<string, string> | null {
  const url = 'http://example.com/';
  switch (vendor) {
    case 'ruijie-cloud': return { gw_id: ap.replaceAll(':', ''), gw_address: '192.168.110.2', gw_port: '2060', mac, apmac: ap, ssid, url };
    case 'wifidog': return { gw_id: ap.replaceAll(':', ''), gw_address: '192.168.1.1', gw_port: '2060', mac, url };
    case 'unifi': return { id: mac, ap, ssid, url, t: '1' };
    case 'omada': return { clientMac: mac, apMac: ap, ssidName: ssid, radioId: '0', site: 'Default', redirectUrl: url };
    case 'meraki': return { client_mac: mac, node_mac: ap, base_grant_url: 'https://n1.network-auth.com/splash/grant', user_continue_url: url };
    case 'mikrotik': return { mac, ap, ip: '10.5.50.9', login: 'http://10.5.50.1/login', dst: url };
    case 'aruba': return { cmd: 'login', mac, essid: ssid, ip: '10.0.0.5', apmac: ap, switchip: 'securelogin.arubanetworks.com', url };
    case 'cisco': return { switch_url: 'https://192.0.2.1/login.html', ap_mac: ap, client_mac: mac, ssid, redirect: url };
    case 'fortinet': return { post: 'https://10.0.0.1:1003/fgtauth', magic: '0', usermac: mac, apmac: ap, userip: '10.0.0.5', ssid };
    case 'ruckus': return { sip: '10.0.0.3', uip: '10.0.0.5', client_mac: mac, mac: ap, ssid, url };
    case 'cambium': return { ga_ssid: ssid, ga_ap_mac: ap, ga_srvr: '10.0.0.4', ga_cmac: mac, ga_Qv: '0', ga_orig_url: url };
    case 'grandstream': return { login_url: 'http://192.168.1.2:8080/gwn_login', ap_mac: ap, client_mac: mac, orig_url: url, ssid };
    case 'coova': return { res: 'notyet', uamip: '10.1.0.1', uamport: '3990', challenge: '00'.repeat(16), mac, called: ap, ssid, userurl: url };
    case 'simulator': return { client_mac: mac, ap_mac: ap, ssid, url };
    default: return null;
  }
}
