// SPDX-License-Identifier: GPL-3.0-or-later
//
// 阈值的相互关系：生成的头文件能编译、取到值，并且档界保持有序。有人把 thresholds.json
// 改乱（比如档界颠倒）会在这里变红。
#include "config/Thresholds.h"
#include "voice/VoiceBandwidth.h"
#include "voice/VoiceBandwidthDetail.h"
#include <catch2/catch_test_macros.hpp>

namespace thr = miciri::thr;

TEST_CASE("thresholds keep their bands in order")
{
    CHECK(thr::gain::tp_too_quiet_below_dbfs < thr::gain::tp_quiet_below_dbfs);
    CHECK(thr::gain::tp_quiet_below_dbfs < thr::gain::target_peak_dbfs);
    CHECK(thr::gain::target_peak_dbfs < thr::gain::tp_loud_above_dbfs);
    CHECK(thr::gain::tp_loud_above_dbfs < thr::gain::tp_too_loud_above_dbfs);
    CHECK(thr::gain::tp_too_loud_above_dbfs < 0.0);
    CHECK((thr::gain::clip_digital_threshold > 0.9 && thr::gain::clip_digital_threshold < 1.0));
    CHECK(thr::gain::true_peak_oversample_le_96k >= thr::gain::true_peak_oversample_gt_96k);

    CHECK(thr::noise::snr_bad_below_db < thr::noise::snr_good_above_db);
    // 说话的底线换成更低的百分位才有用；跨度不小于 speech_over_p10_db 时，被 P10 削掉一截的说话就进不了这条判断
    CHECK(thr::noise::speech_low_percentile < thr::noise::percentile);
    CHECK(thr::noise::speech_low_percentile > 0.0);
    CHECK(thr::noise::speech_min_range_db < thr::noise::speech_over_p10_db);
    CHECK(thr::noise::speech_low_below_p10_db > 0.0);
    CHECK(thr::noise::speech_dip_db > 0.0);
    CHECK(thr::noise::speech_dip_min_count > 0);
    CHECK(thr::reverb::dry_below_s < thr::reverb::normal_below_s);
    CHECK(thr::reverb::normal_below_s < thr::reverb::boomy_below_s);
    CHECK(thr::reverb::fit_end_db < thr::reverb::fit_start_db);
    CHECK(thr::direct_ratio::direct_window_start_ms < thr::direct_ratio::direct_window_end_ms);

    CHECK(thr::no_signal::abs_dbfs < 0.0);
    CHECK(thr::no_signal::near_silence_dbfs < thr::no_signal::abs_dbfs);
    CHECK(thr::no_signal::strict_zero_window_s < thr::no_signal::low_flat_window_s);
    // 低于 24 位的一格：声卡给的非零样本都不当作 0，设备处理判 16 位格点的容差也认不错 24 位的样本。
    // 又比实测的插件残留（约 -200 dBFS）高出 20 dB 以上
    CHECK(thr::no_signal::silent_amplitude < 0.5 / 8388608.0);
    CHECK(thr::no_signal::silent_amplitude > 1e-9);
    CHECK(thr::channel_check::one_quiet_delta_db < thr::channel_check::one_sided_delta_db);

    CHECK(thr::hum::buzz_above_hz < thr::hum::whistle_min_hz);
    CHECK(thr::hum::whistle_min_hz <= thr::hum::harmonic_max_hz);
    CHECK(thr::hum::min_stable_harmonics <= thr::hum::count_harmonics_up_to);
    CHECK((thr::hum::f0_candidates_hz[0] > 0.0 && thr::hum::f0_candidates_hz[1] > thr::hum::f0_candidates_hz[0]));
    CHECK(thr::hum::slight_below_over_floor_db > thr::hum::peak_over_median_db);
    CHECK(thr::hum::whistle_min_hz < thr::hum::whistle_max_hz);
    CHECK(thr::hum::whistle_min_dbfs < 0.0);

    CHECK(thr::direction::small_difference_db < thr::direction::repeat_trigger_db);
    CHECK(thr::direction::repeat_trigger_db < thr::direction::priority_db);
    CHECK((thr::direction::quiet_percentile > 0.0 && thr::direction::quiet_percentile < 50.0));
    CHECK(thr::direction::guard_min_level_dbfs < 0.0);
    CHECK(thr::direction::guard_min_over_quiet_db > 0.0);
    CHECK(thr::direction::guard_quiet_check_below_dbfs > thr::direction::guard_min_level_dbfs);
    CHECK(thr::direction::guard_quiet_check_below_dbfs < 0.0);

    CHECK(thr::voice_bandwidth::spectrum_nominal_hz == miciri::core::kVoiceSpectrumHz);
    CHECK(thr::voice_bandwidth::spectrum_ref_band_hz[0] == miciri::core::kVoiceSpectrumHz[9]);
    CHECK(thr::voice_bandwidth::spectrum_ref_band_hz[1] == miciri::core::kVoiceSpectrumHz[16]);
    CHECK(thr::voice_bandwidth::pause_guard_floor_pct > 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_floor_pct < thr::voice_bandwidth::quiet_pct);
    CHECK(thr::voice_bandwidth::pause_guard_floor_margin_db > 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_min_run_ms > 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_max_gap_frames >= 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_wdb_std_max_db > 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_iqr_band_hz[0] == miciri::core::kVoiceSpectrumHz[9]);
    CHECK(thr::voice_bandwidth::pause_guard_iqr_band_hz[1] == miciri::core::kVoiceSpectrumHz[21]);
    CHECK(thr::voice_bandwidth::pause_guard_band_iqr_max_db > 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_vshare_voice_band_hz[0] >=
          thr::voice_bandwidth::pause_guard_vshare_total_band_hz[0]);
    CHECK(thr::voice_bandwidth::pause_guard_vshare_voice_band_hz[1] <=
          thr::voice_bandwidth::pause_guard_vshare_total_band_hz[1]);
    CHECK(thr::voice_bandwidth::pause_guard_vshare_4k_max_db < 0.0);
    CHECK(thr::voice_bandwidth::pause_guard_low_level_diff_db > 0.0);
    CHECK(thr::voice_bandwidth::cutoff_lacking_below_hz < thr::voice_bandwidth::cutoff_detect_max_hz);
    CHECK(thr::voice_bandwidth::cutoff_hinge_max_hz < thr::voice_bandwidth::cutoff_detect_max_hz);
    CHECK(thr::voice_bandwidth::cutoff_lacking_below_hz < thr::voice_bandwidth::topcut_noise_aa_min_hz);
    CHECK(thr::voice_bandwidth::cutoff_lacking_below_hz < thr::voice_bandwidth::topcut_speech_hinge_max_hz);
    CHECK(thr::voice_bandwidth::topcut_speech_hinge_max_hz < thr::voice_bandwidth::topcut_speech_detect_max_hz);
    CHECK(thr::voice_bandwidth::topcut_speech_left_slope_min_db_oct <
          thr::voice_bandwidth::topcut_speech_nat_slope_cap_db_oct);
    CHECK(thr::voice_bandwidth::topcut_speech_nat_slope_cap_db_oct <
          thr::voice_bandwidth::topcut_speech_left_slope_max_db_oct);
    CHECK(thr::voice_bandwidth::topcut_speech_att_16k_min_db < thr::voice_bandwidth::topcut_speech_att_bot_min_db);
    CHECK(thr::voice_bandwidth::tone_missing_rel_below_db < thr::voice_bandwidth::tone_ok_rel_min_db);
    // 深谷规则只管参考频带以上；参考频带及以下的缺失色调只由低切判据给出。
    CHECK(thr::voice_bandwidth::tone_missing_band_hz[0] > thr::voice_bandwidth::spectrum_ref_band_hz[1]);
    // 低切的谱形门：分母不含人声频带以下，比值不会因低切而变大；门限比高频那份宽，但仍低于 0 dB。
    CHECK(thr::lowcut::pause_vshare_max_db < 0.0);
    CHECK(thr::lowcut::pause_vshare_max_db > thr::voice_bandwidth::pause_guard_vshare_4k_max_db);

    // 1/12 倍频程判据频率换算回栅格索引后，必须与各判据段位置一致。
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_noise_mid_max_hz) == 9);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_low_max_hz) == 17);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_noise_trim_min_hz) == 17);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_speech_trim_min_hz) == 18);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_hinge_search_min_hz) == 14);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_noise_hinge_search_max_hz) == 25);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_speech_hinge_search_max_hz) == 24);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_speech_left_snr_max_hz) == 14);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_speech_high_noise_min_hz) == 22);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_speech_att_16k_hz) == 24);
    CHECK(miciri::core::voice::topBandIndex(thr::voice_bandwidth::topcut_noise_speech_top_min_hz) == 26);
}
