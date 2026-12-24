// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import dns from 'node:dns';
import { BlockList, isIP, LookupFunction } from 'node:net';

// Địa chỉ do người dùng nhập, nên không được để máy chủ gọi vào mạng nội bộ của chính nó.
const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
// IPv6: chỉ 2000::/3 là địa chỉ công khai; trong đó bỏ 6to4 và Teredo vì có thể gói địa chỉ IPv4 nội bộ.
const outside6 = new BlockList();
outside6.addSubnet('2000::', 3, 'ipv6');
const tunnel6 = new BlockList();
tunnel6.addSubnet('2002::', 16, 'ipv6');
tunnel6.addSubnet('2001::', 32, 'ipv6');
export const isPublicAddress = (ip: string) => (isIP(ip) === 4 ? !inside.check(ip, 'ipv4') : outside6.check(ip, 'ipv6') && !tunnel6.check(ip, 'ipv6'));

/** Kiểm tra đúng địa chỉ sắp kết nối, nên tên miền đổi IP giữa chừng cũng không lách được. */
export const guardedLookup = (allowPrivate: boolean): LookupFunction => (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, found) => {
  if (e) return done(e, '', 4);
  if (!allowPrivate && found.some((a) => !isPublicAddress(a.address))) return done(new Error('địa chỉ nằm trong mạng nội bộ'), '', 4);
  if (options.all) return (done as any)(null, found);
  done(null, found[0]!.address, found[0]!.family);
});
