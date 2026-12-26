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
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Strictly read-only, offline, zero-key ISO 7816-4 / EMV NCMC (RuPay) balance reader.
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
    };
    private static final byte[] GET_9F79 = hex("80CA9F7900");
    private static final byte[] GET_9F5D = hex("80CA9F5D00");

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
            iso.setTimeout(2500);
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

            byte[] selectedResp = null;
            boolean lockedSecurity = false;
            for (byte[] aid : candidates) {
                byte[] cmd = buildSelectAid(aid);
                byte[] resp = transceiveSafe(iso, cmd);
                if (isOk(resp)) {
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

            // 2. Try reading offline balance tags (9F79, then 9F5D).
            Long balancePaise = null;
            String balanceSource = null;
            byte[] r79 = transceiveSafe(iso, GET_9F79);
            if (isOk(r79)) {
                balancePaise = parseBalanceTag(r79, 0x9F, 0x79);
                if (balancePaise != null) balanceSource = "9F79";
            } else if (isSecurityLocked(r79)) {
                lockedSecurity = true;
            }

            if (balancePaise == null) {
                byte[] r5d = transceiveSafe(iso, GET_9F5D);
                if (isOk(r5d)) {
                    balancePaise = parseBalanceTag(r5d, 0x9F, 0x5D);
                    if (balancePaise != null) balanceSource = "9F5D";
                } else if (isSecurityLocked(r5d)) {
                    lockedSecurity = true;
                }
            }

            // 3. Also peek at standard EMV records (SFI 1 & 2) for masked last 4 digits (and balance tags if missing).
            String last4 = null;
            int[][] records = new int[][] { { 1, 1 }, { 1, 2 }, { 2, 1 }, { 2, 2 } };
            for (int[] rec : records) {
                byte sfi = (byte) ((rec[0] << 3) | 4);
                byte[] readCmd = new byte[] { 0x00, (byte) 0xB2, (byte) rec[1], sfi, 0x00 };
                byte[] rr = transceiveSafe(iso, readCmd);
                if (!isOk(rr)) continue;
                if (last4 == null) last4 = extractMaskedLast4(rr);
                if (balancePaise == null) {
                    Long b = parseBalanceTag(rr, 0x9F, 0x79);
                    if (b == null) b = parseBalanceTag(rr, 0x9F, 0x5D);
                    if (b != null) {
                        balancePaise = b;
                        balanceSource = "record";
                    }
                }
                if (last4 != null && balancePaise != null) break;
            }

            out.put("cardType", "RuPay / NCMC");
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
}
