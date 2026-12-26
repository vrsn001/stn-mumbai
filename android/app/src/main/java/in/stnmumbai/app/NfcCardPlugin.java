package in.stnmumbai.app;

import android.app.Activity;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.os.Bundle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.List;

/**
 * Strictly read-only, offline, zero-key ISO 7816-4 / EMV NCMC (RuPay qSPARC) balance reader.
 * Privacy guarantee: full PAN is NEVER stored, logged, or sent across the JS bridge —
 * only the masked last 4 digits are returned.
 */
@CapacitorPlugin(name = "NfcCard")
public class NfcCardPlugin extends Plugin {

    private static final byte[] SELECT_PPSE = hex("00A404000E325041592E5359532E444446303100");
    private static final byte[][] FALLBACK_AIDS = new byte[][] {
        hex("A0000005241010"),
        hex("A0000005241011"),
        hex("A0000005241020"),
        hex("A0000005241030"),
    };
    private static final int[][] BALANCE_PROBES = new int[][] {
        { 0x80, 0x9F, 0x79 },
        { 0x80, 0x9F, 0x5D },
        { 0x80, 0x9F, 0x50 },
    };

    private volatile boolean scanning;

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        Activity act = getActivity();
        NfcAdapter adapter = act != null ? NfcAdapter.getDefaultAdapter(act) : null;
        out.put("supported", adapter != null);
        out.put("enabled", adapter != null && adapter.isEnabled());
        out.put("scanning", scanning);
        call.resolve(out);
    }

    @PluginMethod
    public void startScan(PluginCall call) {
        Activity act = getActivity();
        if (act == null || act.isFinishing() || act.isDestroyed()) {
            call.reject("Activity unavailable");
            return;
        }
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(act);
        if (adapter == null) {
            JSObject out = new JSObject();
            out.put("started", false);
            out.put("reason", "no_nfc");
            call.resolve(out);
            return;
        }
        if (!adapter.isEnabled()) {
            JSObject out = new JSObject();
            out.put("started", false);
            out.put("reason", "disabled");
            call.resolve(out);
            return;
        }

        int flags =
            NfcAdapter.FLAG_READER_NFC_A |
            NfcAdapter.FLAG_READER_NFC_B |
            NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
        Bundle extras = new Bundle();
        extras.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250);

        act.runOnUiThread(() -> {
            try {
                adapter.enableReaderMode(act, this::onTagDiscovered, flags, extras);
                scanning = true;
                JSObject out = new JSObject();
                out.put("started", true);
                call.resolve(out);
            } catch (RuntimeException e) {
                scanning = false;
                call.reject("Could not start NFC reader", e);
            }
        });
    }

    @PluginMethod
    public void stopScan(PluginCall call) {
        disableReader();
        call.resolve();
    }

    @Override
    protected void handleOnPause() {
        disableReader();
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        disableReader();
        super.handleOnDestroy();
    }

    private void disableReader() {
        if (!scanning) return;
        scanning = false;
        Activity act = getActivity();
        if (act == null) return;
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(act);
        if (adapter == null) return;
        act.runOnUiThread(() -> {
            try {
                adapter.disableReaderMode(act);
            } catch (RuntimeException ignored) {}
        });
    }

    private void onTagDiscovered(Tag tag) {
        JSObject result = readCard(tag);
        if (result != null) {
            try {
                notifyListeners("card", result);
            } catch (RuntimeException ignored) {}
        }
    }

    private JSObject readCard(Tag tag) {
        JSObject out = new JSObject();
        IsoDep iso = IsoDep.get(tag);
        if (iso == null) {
            out.put("status", "unsupported");
            out.put("cardType", "Legacy / proprietary card");
            out.put("message", "This looks like an older encrypted card (such as legacy Line 1). Check balance at the station AVM kiosk or upgrade to an NCMC card.");
            return out;
        }

        try {
            iso.setTimeout(4000);
            iso.connect();

            // 1. Discover RuPay / NCMC AIDs via PPSE first, then fall back to known AIDs.
            List<byte[]> candidates = new ArrayList<>();
            byte[] ppseResp = transceiveSafe(iso, SELECT_PPSE);
            if (isOk(ppseResp)) {
                collectRupayAids(ppseResp, candidates);
            }
            for (byte[] fallback : FALLBACK_AIDS) {
                if (!containsBytes(candidates, fallback)) candidates.add(fallback);
            }

            byte[] selectedAid = null;
            byte[] selectedResp = null;
            boolean lockedSecurity = false;
            for (byte[] aid : candidates) {
                byte[] cmd = buildSelectAid(aid);
                byte[] resp = transceiveSafe(iso, cmd);
                if (isOk(resp)) {
                    selectedAid = aid;
                    selectedResp = resp;
                    break;
                }
                if (isSecurityLocked(resp)) lockedSecurity = true;
            }

            if (selectedResp == null) {
                out.put("status", lockedSecurity ? "locked" : "unsupported");
                out.put("cardType", "Non-NCMC or locked card");
                out.put("message", lockedSecurity
                    ? "Card detected, but the issuer blocked reading."
                    : "No readable RuPay / NCMC wallet found. Legacy Line 1 cards are encrypted and cannot be read by phone NFC.");
                return out;
            }

            Long balancePaise = null;
            String balanceSource = null;
            String last4 = null;

            // Check FCI directly for inline balance tags.
            balancePaise = parseBalanceTag(selectedResp, 0x9F, 0x79);
            if (balancePaise != null) {
                balanceSource = "FCI:9F79";
            } else {
                balancePaise = parseBalanceTag(selectedResp, 0x9F, 0x5D);
                if (balancePaise != null) balanceSource = "FCI:9F5D";
            }

            // 2. Build RuPay qSPARC-accurate zero-amount GPO (80 A8) IMMEDIATELY after SELECT.
            byte[] pdol = findTlvValue(selectedResp, 0x9F, 0x38);
            byte[] gpoResp = null;
            byte[] afl = null;
            try {
                byte[] gpoCmd = buildGpoCommand(pdol, (byte) 0x31);
                gpoResp = transceiveSafe(iso, gpoCmd);

                if (!isOk(gpoResp) && pdol != null) {
                    byte[] retry = transceiveSafe(iso, buildGpoCommand(pdol, (byte) 0x00));
                    if (isOk(retry)) gpoResp = retry;
                    else if (isSecurityLocked(retry)) lockedSecurity = true;
                }

                if (!isOk(gpoResp)) {
                    byte[] retry = transceiveSafe(iso, hex("80A8000002830000"));
                    if (isOk(retry)) gpoResp = retry;
                    else if (isSecurityLocked(retry)) lockedSecurity = true;
                }
            } catch (IOException ignored) {}

            if (isOk(gpoResp)) {
                afl = extractAfl(gpoResp);
                if (balancePaise == null) {
                    balancePaise = parseBalanceTag(gpoResp, 0x9F, 0x79);
                    if (balancePaise != null) balanceSource = "GPO:9F79";
                }
                if (balancePaise == null) {
                    balancePaise = parseBalanceTag(gpoResp, 0x9F, 0x5D);
                    if (balancePaise != null) balanceSource = "GPO:9F5D";
                }
                last4 = extractMaskedLast4(gpoResp);
            }

            // 3. Read AFL records immediately after GPO (zero invalid commands in between).
            List<int[]> records = buildRecordList(afl);
            for (int[] rec : records) {
                byte sfi = (byte) ((rec[0] << 3) | 4);
                byte[] readCmd = new byte[] { 0x00, (byte) 0xB2, (byte) rec[1], sfi, 0x00 };
                byte[] rr;
                try {
                    rr = transceiveSafe(iso, readCmd);
                } catch (IOException e) {
                    break;
                }
                if (!isOk(rr)) continue;
                if (last4 == null) last4 = extractMaskedLast4(rr);
                if (balancePaise == null) {
                    Long b = parseBalanceTag(rr, 0x9F, 0x79);
                    if (b == null) b = parseBalanceTag(rr, 0x9F, 0x5D);
                    if (b == null) b = parseBalanceTag(rr, 0x9F, 0x50);
                    if (b != null) {
                        balancePaise = b;
                        balanceSource = "REC:" + rec[0] + "." + rec[1];
                    }
                }
                if (last4 != null && balancePaise != null) break;
            }

            // 4. Probe standard offline balance tags (80 CA only — never 00 CA which returns 6E00).
            if (balancePaise == null) {
                for (int[] p : BALANCE_PROBES) {
                    int cla = p[0], t1 = p[1], t2 = p[2];
                    byte[] cmd = new byte[] { (byte) cla, (byte) 0xCA, (byte) t1, (byte) t2, 0x00 };
                    byte[] r;
                    try {
                        r = transceiveSafe(iso, cmd);
                    } catch (IOException e) {
                        break;
                    }
                    if (isOk(r)) {
                        Long b = parseBalanceTag(r, t1, t2);
                        if (b == null && bodyLen(r) >= 1 && bodyLen(r) <= 6) {
                            b = decodeBcd(Arrays.copyOf(r, bodyLen(r)));
                        }
                        if (b != null) {
                            balancePaise = b;
                            balanceSource = String.format("%02X%02X", t1, t2);
                            break;
                        }
                    } else if (isSecurityLocked(r)) {
                        lockedSecurity = true;
                    }
                }
            }

            out.put("cardType", selectedAid != null && startsWith(selectedAid, hex("A000000524")) ? "RuPay / NCMC" : "EMV card");
            if (last4 != null) out.put("last4", last4);

            if (balancePaise != null) {
                out.put("status", "ok");
                out.put("balanceRupees", balancePaise / 100.0);
                if (balanceSource != null) out.put("source", balanceSource);
                out.put("message", "Offline wallet balance read directly from your card.");
            } else if (lockedSecurity) {
                out.put("status", "locked");
                out.put("message", "NCMC card detected, but this bank locks offline balance reading over NFC. Check balance in your issuer app or at a station AVM.");
            } else {
                out.put("status", "no_balance");
                out.put("message", "NCMC card detected, but no readable offline balance tag was exposed by this card.");
            }
            return out;
        } catch (IOException e) {
            out.put("status", "error");
            out.put("message", "Card moved too fast. Hold it flat against the back of your phone for 1 second.");
            return out;
        } finally {
            try {
                iso.close();
            } catch (IOException ignored) {}
        }
    }

    private static byte[] transceiveSafe(IsoDep iso, byte[] cmd) throws IOException {
        return iso.transceive(cmd);
    }

    private static boolean isOk(byte[] resp) {
        return resp != null && resp.length >= 2 && resp[resp.length - 2] == (byte) 0x90 && resp[resp.length - 1] == 0x00;
    }

    private static boolean isSecurityLocked(byte[] resp) {
        return resp != null && resp.length >= 2 && resp[resp.length - 2] == 0x69 && (resp[resp.length - 1] == (byte) 0x82 || resp[resp.length - 1] == (byte) 0x85);
    }

    private static byte[] buildSelectAid(byte[] aid) {
        byte[] cmd = new byte[aid.length + 6];
        cmd[0] = 0x00;
        cmd[1] = (byte) 0xA4;
        cmd[2] = 0x04;
        cmd[3] = 0x00;
        cmd[4] = (byte) aid.length;
        System.arraycopy(aid, 0, cmd, 5, aid.length);
        cmd[cmd.length - 1] = 0x00;
        return cmd;
    }

    private static void collectRupayAids(byte[] data, List<byte[]> out) {
        byte[] prefix = hex("A000000524");
        for (int i = 0; i + 2 < data.length - 2; i++) {
            if (data[i] == 0x4F) {
                int len = data[i + 1] & 0xFF;
                if (len >= 5 && len <= 16 && i + 2 + len <= data.length - 2) {
                    byte[] aid = Arrays.copyOfRange(data, i + 2, i + 2 + len);
                    if (startsWith(aid, prefix) && !containsBytes(out, aid)) {
                        out.add(aid);
                    }
                }
            }
        }
    }

    /** Finds a 2-byte EMV tag (e.g. 9F 79 / 9F 5D) and decodes BCD paise safely. */
    private static Long parseBalanceTag(byte[] resp, int t1, int t2) {
        int end = resp.length - 2;
        for (int i = 0; i + 3 < end; i++) {
            if ((resp[i] & 0xFF) == t1 && (resp[i + 1] & 0xFF) == t2) {
                int len = resp[i + 2] & 0xFF;
                if (len >= 1 && len <= 6 && i + 3 + len <= end) {
                    byte[] val = Arrays.copyOfRange(resp, i + 3, i + 3 + len);
                    Long bcd = decodeBcd(val);
                    if (bcd != null && bcd >= 0 && bcd <= 50_000_000L) return bcd;
                }
            }
        }
        return null;
    }

    private static Long decodeBcd(byte[] bytes) {
        long n = 0;
        for (byte b : bytes) {
            int hi = (b >> 4) & 0x0F;
            int lo = b & 0x0F;
            if (hi > 9 || lo > 9) return null;
            n = n * 100 + hi * 10L + lo;
        }
        return n;
    }

    /** Extracts ONLY the last 4 digits of PAN (tag 5A) or Track 2 (tag 57) — never stores full PAN. */
    private static String extractMaskedLast4(byte[] resp) {
        int end = resp.length - 2;
        for (int i = 0; i + 2 < end; i++) {
            int tag = resp[i] & 0xFF;
            if (tag == 0x5A) {
                int len = resp[i + 1] & 0xFF;
                if (len >= 4 && len <= 10 && i + 2 + len <= end) {
                    StringBuilder digits = new StringBuilder();
                    for (int j = i + 2; j < i + 2 + len; j++) {
                        int hi = (resp[j] >> 4) & 0x0F;
                        int lo = resp[j] & 0x0F;
                        if (hi <= 9) digits.append(hi);
                        if (lo <= 9) digits.append(lo);
                    }
                    if (digits.length() >= 4) {
                        return digits.substring(digits.length() - 4);
                    }
                }
            } else if (tag == 0x57) {
                int len = resp[i + 1] & 0xFF;
                if (len >= 4 && len <= 20 && i + 2 + len <= end) {
                    StringBuilder pan = new StringBuilder();
                    for (int j = i + 2; j < i + 2 + len; j++) {
                        int hi = (resp[j] >> 4) & 0x0F;
                        int lo = resp[j] & 0x0F;
                        if (hi == 0x0D || hi > 9) break;
                        pan.append(hi);
                        if (lo == 0x0D || lo > 9) break;
                        pan.append(lo);
                    }
                    if (pan.length() >= 4) {
                        return pan.substring(pan.length() - 4);
                    }
                }
            }
        }
        return null;
    }

    private static boolean startsWith(byte[] data, byte[] prefix) {
        if (data.length < prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) {
            if (data[i] != prefix[i]) return false;
        }
        return true;
    }

    private static boolean containsBytes(List<byte[]> list, byte[] target) {
        for (byte[] item : list) {
            if (Arrays.equals(item, target)) return true;
        }
        return false;
    }

    private static byte[] hex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static int bodyLen(byte[] resp) {
        return resp != null && resp.length >= 2 ? resp.length - 2 : 0;
    }

    /** Builds a zero-amount read-only GPO APDU matching the card's PDOL (tag 9F38). */
    private static byte[] buildGpoCommand(byte[] pdol, byte txnType) {
        if (pdol == null || pdol.length == 0) {
            return hex("80A8000002830000");
        }
        ByteArrayOutputStream dolData = new ByteArrayOutputStream();
        int i = 0;
        Calendar cal = Calendar.getInstance();
        int yy = cal.get(Calendar.YEAR) % 100;
        int mm = cal.get(Calendar.MONTH) + 1;
        int dd = cal.get(Calendar.DAY_OF_MONTH);
        while (i < pdol.length) {
            int t1 = pdol[i++] & 0xFF;
            int tag = t1;
            if ((t1 & 0x1F) == 0x1F && i < pdol.length) {
                int t2 = pdol[i++] & 0xFF;
                tag = (t1 << 8) | t2;
            }
            if (i >= pdol.length) break;
            int len = pdol[i++] & 0xFF;
            byte[] val = new byte[len];
            if (tag == 0x9F66 && len == 4) {
                // TTQ: contactless qVSDC / EMV supported, online/offline indicator safe for read-only.
                val[0] = 0x27; val[1] = 0x00; val[2] = 0x40; val[3] = 0x00;
            } else if (tag == 0x9F40 && len == 5) {
                // Additional Terminal Capabilities (standard RuPay contactless terminal).
                val[0] = (byte) 0xF0; val[1] = 0x00; val[2] = (byte) 0xF0; val[3] = (byte) 0xA0; val[4] = 0x01;
            } else if (tag == 0xDF3A && len == 5) {
                // RuPay Additional Terminal Capabilities Extension (qSPARC v2.0).
                val[0] = 0x00; val[1] = 0x00; val[2] = 0x00; val[3] = 0x00; val[4] = 0x00;
            } else if (tag == 0x9F09 && len == 2) {
                // Terminal Application Version (RuPay 0002).
                val[0] = 0x00; val[1] = 0x02;
            } else if (tag == 0x9F15 && len == 2) {
                // Merchant Category Code: 4111 (passenger transit).
                val[0] = 0x41; val[1] = 0x11;
            } else if ((tag == 0x9F1A || tag == 0x5F2A) && len == 2) {
                // India (0356) / INR (0356).
                val[0] = 0x03; val[1] = 0x56;
            } else if (tag == 0x9A && len == 3) {
                val[0] = toBcd(yy); val[1] = toBcd(mm); val[2] = toBcd(dd);
            } else if (tag == 0x9F21 && len == 3) {
                val[0] = toBcd(cal.get(Calendar.HOUR_OF_DAY));
                val[1] = toBcd(cal.get(Calendar.MINUTE));
                val[2] = toBcd(cal.get(Calendar.SECOND));
            } else if (tag == 0x9C && len == 1) {
                val[0] = txnType;
            } else if (tag == 0x9F37 && len == 4) {
                val[0] = 0x12; val[1] = 0x34; val[2] = 0x56; val[3] = 0x78;
            } else if (tag == 0x9F1C && len == 8) {
                byte[] tid = "00000001".getBytes();
                System.arraycopy(tid, 0, val, 0, 8);
            } else if (tag == 0x9F35 && len == 1) {
                val[0] = 0x22;
            } else if (tag == 0x9F33 && len == 3) {
                val[0] = (byte) 0xE0; val[1] = (byte) 0xF8; val[2] = (byte) 0xC8;
            }
            dolData.write(val, 0, val.length);
        }
        byte[] body = dolData.toByteArray();
        ByteArrayOutputStream cmd = new ByteArrayOutputStream();
        cmd.write(0x80);
        cmd.write(0xA8);
        cmd.write(0x00);
        cmd.write(0x00);
        cmd.write(body.length + 2);
        cmd.write(0x83);
        cmd.write(body.length);
        cmd.write(body, 0, body.length);
        cmd.write(0x00);
        return cmd.toByteArray();
    }

    private static byte toBcd(int v) {
        return (byte) (((v / 10) << 4) | (v % 10));
    }

    /** Extracts AFL (tag 94) from GPO Format 1 (tag 80) or Format 2 (tag 77). */
    private static byte[] extractAfl(byte[] gpoResp) {
        byte[] afl = findTlvValue(gpoResp, 0x94, -1);
        if (afl != null && afl.length >= 4 && afl.length % 4 == 0) return afl;
        byte[] fmt1 = findTlvValue(gpoResp, 0x80, -1);
        if (fmt1 != null && fmt1.length > 2 && (fmt1.length - 2) % 4 == 0) {
            return Arrays.copyOfRange(fmt1, 2, fmt1.length);
        }
        return null;
    }

    /** Builds record list from AFL entries, capped at 12 reads, or falls back to SFI 1..3. */
    private static List<int[]> buildRecordList(byte[] afl) {
        List<int[]> list = new ArrayList<>();
        if (afl != null && afl.length >= 4) {
            for (int i = 0; i + 3 < afl.length && list.size() < 12; i += 4) {
                int sfi = (afl[i] & 0xFF) >> 3;
                int first = afl[i + 1] & 0xFF;
                int last = afl[i + 2] & 0xFF;
                for (int r = first; r <= last && list.size() < 12; r++) {
                    list.add(new int[] { sfi, r });
                }
            }
        }
        if (list.isEmpty()) {
            int[][] defaults = new int[][] { { 1, 1 }, { 1, 2 }, { 2, 1 }, { 2, 2 }, { 3, 1 }, { 3, 2 } };
            for (int[] d : defaults) list.add(d);
        }
        return list;
    }

    /** Finds a 1-byte (t2 < 0) or 2-byte BER-TLV tag value recursively inside an APDU response. */
    private static byte[] findTlvValue(byte[] resp, int t1, int t2) {
        int end = bodyLen(resp);
        return findTlvValueRec(resp, 0, end, t1, t2, 0);
    }

    private static byte[] findTlvValueRec(byte[] data, int start, int end, int want1, int want2, int depth) {
        if (depth > 5) return null;
        int i = start;
        while (i < end) {
            int t1 = data[i++] & 0xFF;
            if (t1 == 0x00 || t1 == 0xFF) continue;
            boolean constructed = (t1 & 0x20) != 0;
            int t2 = -1;
            if ((t1 & 0x1F) == 0x1F) {
                if (i >= end) break;
                t2 = data[i++] & 0xFF;
            }
            if (i >= end) break;
            int len = data[i++] & 0xFF;
            if ((len & 0x80) != 0) {
                int numBytes = len & 0x7F;
                if (numBytes == 0 || numBytes > 2 || i + numBytes > end) break;
                len = 0;
                for (int k = 0; k < numBytes; k++) len = (len << 8) | (data[i++] & 0xFF);
            }
            if (i + len > end) break;
            if (t1 == want1 && t2 == want2) {
                return Arrays.copyOfRange(data, i, i + len);
            }
            if (constructed && len > 0) {
                byte[] nested = findTlvValueRec(data, i, i + len, want1, want2, depth + 1);
                if (nested != null) return nested;
            }
            i += len;
        }
        return null;
    }
}
