# GroundTalk v1.0.0 — Julia SSOT (Single Source of Truth)
# 1:1 Zero-Server P2P Privacy Ratchet + NFC Proof-of-Presence + Burn State Machine
# Strictly 0-GC, fixed-size, no heap allocation, no unbounded loops.

module GroundTalkCore

const NFC_MAX_RTT_US::Float64 = 8000.0   # 8.0 ms physical proximity bound
const MAX_RATCHET_SKIP::Int32 = 64

"""
Verify physical NFC proximity bound (Proof-of-Presence) and channel liveness.
Returns 1 if valid physical tap within 8ms RTT and channel not burned, else 0.
"""
function verify_nfc_presence(rtt_us::Float64, burned::Int32)::Int32
    if burned != Int32(0)
        return Int32(0)
    end
    if rtt_us <= 0.0 || rtt_us > NFC_MAX_RTT_US
        return Int32(0)
    end
    return Int32(1)
end

"""
Deterministic monotonic ratchet counter check (anti-replay + bounded skip).
Returns 1 if incoming msg_seq is strictly ahead within MAX_RATCHET_SKIP, else 0.
"""
function verify_ratchet_window(last_seq::Int32, incoming_seq::Int32, burned::Int32)::Int32
    if burned != Int32(0)
        return Int32(0)
    end
    delta = incoming_seq - last_seq
    if delta <= Int32(0) || delta > MAX_RATCHET_SKIP
        return Int32(0)
    end
    return Int32(1)
end

end # module
