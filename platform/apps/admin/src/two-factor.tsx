// © 2026 WiFi Marketing. Tác giả: Nguyễn Văn Phước, Viễn thông Đắk Lắk. Xem LICENSE.
import QRCode from 'qrcode';
import { useState } from 'react';
import { api, Row } from './api';
import { alertError, Copy, useLoad } from './pages';
import { Field, Form, Notice, Tag } from './ui';

const password: Field = { name: 'password', label: 'Mật khẩu của bạn', type: 'password', required: true };
const code: Field = { name: 'code', label: 'Mã 6 số đang hiện trên điện thoại', code: true, required: true };

/** Bật và tắt đăng nhập hai lớp cho chính mình, nằm trong hộp Tài khoản. */
export function TwoFactor() {
  const { data: me, reload } = useLoad<Row>('/me');
  const [step, setStep] = useState<'' | 'password' | 'scan' | 'codes' | 'off'>('');
  const [setup, setSetup] = useState<Row>({});
  const [codes, setCodes] = useState<string[]>([]);
  if (!me) return null;
  const cancel = () => setStep('');
  return <>
    <div className="form"><h3>Đăng nhập hai lớp</h3>
      {!step && <><p>{me.totp_on ? <><Tag kind="ok">Đang bật</Tag> Còn {me.recovery_left} mã dự phòng.</> : 'Đang tắt. Khi bật, đăng nhập cần thêm mã trên điện thoại, nên người biết mật khẩu cũng không vào được.'}</p>
        {me.totp_on && me.recovery_left < 3 && <Notice kind="warn">Sắp hết mã dự phòng. Hãy tắt rồi bật lại để nhận mã mới.</Notice>}
        <div className="buttons"><button className="quiet" onClick={() => setStep(me.totp_on ? 'off' : 'password')}>{me.totp_on ? 'Tắt hai lớp' : 'Bật hai lớp'}</button></div></>}
      {step === 'scan' && <><p>Mở Google Authenticator, Microsoft Authenticator hoặc ứng dụng tương tự, chọn thêm tài khoản rồi quét mã này.</p>
        {setup.qr && <img src={setup.qr} width={180} height={180} alt="Mã QR để thêm vào ứng dụng xác thực" />}
        <p className="muted">Không quét được thì nhập khóa này bằng tay:</p><Copy text={setup.secret} /></>}
      {step === 'codes' && <><Notice kind="ok">Đã bật đăng nhập hai lớp. Các thiết bị khác đã bị đăng xuất.</Notice>
        <p>Hãy cất các mã dự phòng này ở nơi an toàn, ngoài điện thoại. Mỗi mã dùng được một lần khi bạn mất điện thoại, và chỉ hiện lần này.</p><Copy text={codes.join('\n')} />
        <div className="buttons"><button onClick={() => { cancel(); reload(); }}>Tôi đã lưu mã</button></div></>}</div>
    {step === 'password' && <Form key="p" fields={[password]} initial={{}} submitLabel="Tiếp tục" onCancel={cancel} submit={async (v) => {
      const r = await api('POST', '/me/two-factor/setup', v);
      setSetup({ ...r, qr: await QRCode.toDataURL(r.uri, { margin: 2, width: 360 }).catch(alertError) });
      setStep('scan');
    }} />}
    {step === 'scan' && <Form key="s" fields={[code]} initial={{}} submitLabel="Bật hai lớp" onCancel={cancel} submit={(v) => api('POST', '/me/two-factor/enable', v).then((r) => { setCodes(r.recovery_codes); setSetup({}); setStep('codes'); })} />}
    {step === 'off' && <Form key="o" fields={[password, { ...code, label: 'Mã trên điện thoại hoặc mã dự phòng' }]} initial={{}} submitLabel="Tắt hai lớp" onCancel={cancel} submit={(v) => api('POST', '/me/two-factor/disable', v).then(() => { cancel(); reload(); })} />}
  </>;
}
