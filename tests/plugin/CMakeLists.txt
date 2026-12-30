# SPDX-License-Identifier: GPL-3.0-or-later
#
# 插件测试：处理器的逐位直通与电平（不链 WebView），以及编辑器反复开关。
# 只建 core 的构建里没有 JUCE，整个目录跳过。
if(MICIRI_CORE_ONLY)
  return()
endif()

# JUCE 模块会给链接它的目标加 C 源文件，而根 project() 只开了 CXX，所以这里补开 C（见 src/plugin/CMakeLists.txt）。
enable_language(C)

set(_plugin_src "${CMAKE_SOURCE_DIR}/src/plugin")
# 带探针（MICIRI_HOST_PROBE=1）编处理器时要一起编的探针源文件；探针写快照用编辑器同一个拼装函数
set(_probe_src "${_plugin_src}/HostProbe.cpp" "${_plugin_src}/HostProbeScript.cpp" "${_plugin_src}/HostProbeRunner.cpp"
  "${_plugin_src}/BridgeSnapshot.cpp")

# 处理器测试自己提供 createEditor 的空实现，所以不用链编辑器与 WebView。
miciri_add_test(NAME plugin_passthrough
  SOURCES passthrough_test.cpp EditorStub.cpp "${_plugin_src}/MiciriProcessor.cpp"
  LINK miciri_session juce::juce_audio_processors)

# 工程状态：处理器 A 做完一步后取状态、处理器 B 读回，快照一致；zlib 压缩与坏数据（读写本身在 tests/session/state_test.cpp）；
# 界面停的那一页跟着存，读回后快照的 nav 是它（所以一起编快照的拼装）。
# 测试线程跑一会儿消息循环，等“工程改了”的通知送到，需要放开模态循环。
miciri_add_test(NAME plugin_state
  SOURCES state_test.cpp EditorStub.cpp "${_plugin_src}/MiciriProcessor.cpp" "${_plugin_src}/BridgeSnapshot.cpp"
  LINK miciri_session juce::juce_audio_processors
  DEFINITIONS JUCE_MODAL_LOOPS_PERMITTED=1)

# 桥快照的拼装（编辑器与宿主探针共用）：键序按契约，输出与抽成共用函数之前的编辑器逐字节相同。
miciri_add_test(NAME plugin_bridge_snapshot
  SOURCES bridge_snapshot_test.cpp EditorStub.cpp "${_plugin_src}/MiciriProcessor.cpp" "${_plugin_src}/BridgeSnapshot.cpp"
  LINK miciri_session juce::juce_audio_processors)

# 界面的导航状态（重开窗口回到上次的页面）：setNav 的参数校验（未知页面、超长字符串、字段矛盾）、坏值回到接通页、
# 处理器存取。参数校验在 BridgeBase.cpp 里，所以一起编。
miciri_add_test(NAME plugin_nav_state
  SOURCES nav_state_test.cpp EditorStub.cpp "${_plugin_src}/MiciriProcessor.cpp" "${_plugin_src}/BridgeBase.cpp"
  LINK miciri_session juce::juce_audio_processors)

# 宿主探针的核心逻辑（全 0 判断、分类、JSON、原子写文件、环境变量开关）与自动操作脚本（解析、按样本秒调度）：
# 不依赖宿主，不看 MICIRI_HOST_PROBE，默认的 OFF 构建里照常编、照常跑。计数部分不依赖 JUCE，JSON 用 juce_core 的解析器核对；
# 脚本解析本身用 juce_core。
miciri_add_test(NAME plugin_host_probe
  SOURCES host_probe_test.cpp host_probe_script_test.cpp "${_plugin_src}/HostProbe.cpp" "${_plugin_src}/HostProbeScript.cpp"
  LINK juce::juce_core)

# 兜底面板的中英法文案与启动阶段的诊断行：纯数据，只用 juce_core。
miciri_add_test(NAME plugin_startup_text
  SOURCES startup_text_test.cpp "${_plugin_src}/StartupText.cpp"
  LINK juce::juce_core)

# 页面活性检查的判定、自动恢复的次数上限，和看门狗用的钟（不计消息线程被卡住的时间）：纯计算，只用 juce_core 的字符串。
miciri_add_test(NAME plugin_page_watch
  SOURCES page_watch_test.cpp
  LINK juce::juce_core)

# 界面语言：桥的 setLang 只认 zh、en、fr，首次启动按系统语言选语言，用户级默认值里存下来的语言读得回。
# 默认值的存储借用测试目录，不碰用户真实的设置文件。
miciri_add_test(NAME plugin_bridge_lang
  SOURCES bridge_lang_test.cpp "${_plugin_src}/BridgeBase.cpp" "${_plugin_src}/UiDefaultsStore.cpp"
  LINK juce::juce_data_structures)

miciri_add_test(NAME plugin_bridge_phrase_checks
  SOURCES bridge_phrase_checks_test.cpp "${_plugin_src}/BridgeBase.cpp" "${_plugin_src}/UiDefaultsStore.cpp"
  LINK juce::juce_data_structures)

# 带探针的处理器：同一份 MiciriProcessor.cpp 在 MICIRI_HOST_PROBE=1 下再编一遍，守住处理器里的接线（计数、写文件的时机、
# 定时器）。数据块的内容、逐位直通同样在这个配置下验证。测试里要自己跑一会儿消息循环，需要放开模态循环。
miciri_add_test(NAME plugin_host_probe_processor
  SOURCES host_probe_processor_test.cpp host_probe_autorun_test.cpp EditorStub.cpp "${_plugin_src}/MiciriProcessor.cpp"
          ${_probe_src}
  LINK miciri_session juce::juce_audio_processors
  DEFINITIONS MICIRI_HOST_PROBE=1 JUCE_MODAL_LOOPS_PERMITTED=1)

# 分配计数器也在带探针的配置下跑一遍：探针开着，processBlock 照样一次分配都不许有。复用 tests/alloc 的用例源文件。
miciri_add_test(NAME alloc_processblock_host_probe
  SOURCES "${CMAKE_SOURCE_DIR}/tests/alloc/alloc_test.cpp" EditorStub.cpp "${_plugin_src}/MiciriProcessor.cpp"
          ${_probe_src}
  LINK miciri_session juce::juce_audio_processors
  DEFINITIONS MICIRI_HOST_PROBE=1
  LABELS alloc)

# 编辑器开关与真页面启动：编辑器源码要自己的 WebView2 链接，所以用 juce_add_console_app 建目标，不走 miciri_add_test。
# 没有显示器（无法开窗）时测试自己 SKIP，登记为“跳过”而不是失败（见文件末尾）。
get_property(_ui_sources GLOBAL PROPERTY MICIRI_PLUGIN_UI_SOURCES)
# JUCE 前端桥脚本的资源测试：用与插件相同的暂存函数（src/plugin/CMakeLists.txt）把脚本编进测试自己的二进制数据，
# 再让 ResourceProvider 按页面路径取。它和编辑器开关共用这个可执行文件（同样需要 ResourceProvider 与 JUCE 的 gui_extra）。
if(NOT COMMAND miciri_stage_juce_frontend)
  message(FATAL_ERROR "miciri_stage_juce_frontend 定义在 src/plugin/CMakeLists.txt，那个目录要先于 tests/ 加入")
endif()
miciri_stage_juce_frontend("${CMAKE_CURRENT_BINARY_DIR}/juce-frontend" _juce_frontend_file)
juce_add_binary_data(MiciriJuceFrontendTestData
  NAMESPACE MiciriJuceFrontendTestData
  HEADER_NAME MiciriJuceFrontendTestData.h
  SOURCES ${_juce_frontend_file})

juce_add_console_app(plugin_editor_open_close
  PRODUCT_NAME "plugin_editor_open_close"
  NEEDS_WEB_BROWSER TRUE
  NEEDS_WEBVIEW2 TRUE)
target_sources(plugin_editor_open_close PRIVATE
  editor_open_close_test.cpp
  editor_boot_test.cpp
  editor_recovery_test.cpp
  frontend_resource_test.cpp
  "${_plugin_src}/MiciriProcessor.cpp"
  "${_plugin_src}/HostProbe.cpp"
  "${_plugin_src}/HostProbeScript.cpp"
  "${_plugin_src}/HostProbeRunner.cpp"
  ${_ui_sources})
if(APPLE)
  target_sources(plugin_editor_open_close PRIVATE editor_recovery_mac_test.mm)
endif()
target_include_directories(plugin_editor_open_close PRIVATE
  "${_plugin_src}" "${CMAKE_SOURCE_DIR}/src" "${CMAKE_SOURCE_DIR}/tests")
# 测试里要自己跑一会儿消息循环（runDispatchLoopUntil），需要放开模态循环。
# 同时带探针：编辑器每次开关要被计数（见 editor_open_close_test.cpp）。
target_compile_definitions(plugin_editor_open_close PRIVATE ${MICIRI_PLUGIN_DEFINITIONS} JUCE_MODAL_LOOPS_PERMITTED=1
  MICIRI_HOST_PROBE=1)
target_link_libraries(plugin_editor_open_close PRIVATE
  miciri_core
  miciri_session
  MiciriJuceFrontendTestData
  Catch2::Catch2WithMain
  juce::juce_audio_processors
  juce::juce_data_structures
  juce::juce_gui_extra)
# 真页面的启动测试要编进插件的那份页面资源；web/ 里没有资源时不建这个目标，测试文件自己整段跳过。
if(TARGET MiciriWebData)
  target_link_libraries(plugin_editor_open_close PRIVATE MiciriWebData)
  target_compile_definitions(plugin_editor_open_close PRIVATE MICIRI_HAVE_WEB_ASSETS=1)
endif()
miciri_target_warnings(plugin_editor_open_close PRIVATE)
miciri_warnings_as_errors(plugin_editor_open_close)
# 同一个可执行文件登记成几条：开关与启动；页面没了之后的恢复（每例要等判定的那几秒，慢得多）；macOS 上另有一条对照。
# 都开真窗口，不同时跑。CI 的 macOS 机器慢，页面启动的等待上限也放宽了（EditorTestSupport.h），所以时间给得多。
add_test(NAME plugin_editor_open_close COMMAND plugin_editor_open_close "~[recovery]~[webkit-default]"
  WORKING_DIRECTORY "${CMAKE_SOURCE_DIR}")
add_test(NAME plugin_editor_recovery COMMAND plugin_editor_open_close "[recovery]"
  WORKING_DIRECTORY "${CMAKE_SOURCE_DIR}")
set(_editor_tests plugin_editor_open_close plugin_editor_recovery)
if(APPLE)
  set(_editor_timeout 600)
  set(_recovery_timeout 1200)
  # WebKit 自己怎么处理网页进程终止：只打印，不判红。必须独占一个进程：别的用例开窗时给 JUCE 的代理类补过方法，
  # 补上就拿不掉，同一个进程里再量，得到的不是 WebKit 自己的做法。
  add_test(NAME plugin_editor_webkit_default COMMAND plugin_editor_open_close "[webkit-default]"
    WORKING_DIRECTORY "${CMAKE_SOURCE_DIR}")
  set_tests_properties(plugin_editor_webkit_default PROPERTIES TIMEOUT 300)
  list(APPEND _editor_tests plugin_editor_webkit_default)
else()
  set(_editor_timeout 180)
  set(_recovery_timeout 600)
endif()
set_tests_properties(plugin_editor_open_close PROPERTIES TIMEOUT ${_editor_timeout})
set_tests_properties(plugin_editor_recovery PROPERTIES TIMEOUT ${_recovery_timeout})
# 整条跳过看输出里的汇总行，不看退出码 4：Catch2 的退出码也是失败断言的个数，恰好失败 4 条会被当成跳过。
set_tests_properties(${_editor_tests} PROPERTIES
  SKIP_REGULAR_EXPRESSION "test cases: *[0-9]+ \\| *[0-9]+ skipped" RESOURCE_LOCK editor_window)
