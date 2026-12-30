# SPDX-License-Identifier: GPL-3.0-or-later
#
# 插件目标 Miciri（VST3，macOS 上再加 AU）。依赖 JUCE，只建 core 的构建里整个跳过。
# 身份变量（公司、厂商码、插件码、bundle、格式、编译定义）在根 CMakeLists.txt 里定义，这里只读。
#
# 页面资源：配置期把 web/ 下的 app、shared、i18n、fonts 按相对路径复制成扁平文件名（斜杠换双下划线）
# 放进构建目录，再经 juce_add_binary_data 编进二进制；ResourceProvider 用同样的映射查找。
# 扁平化是为了不同目录下的同名文件（如多个 index.html）不会在二进制里撞名。
# web/ 里没有任何资源时不建资源目标，编辑器运行时显示兜底面板。
if(MICIRI_CORE_ONLY)
  return()
endif()

# JUCE 的插件格式封装里有 C 源文件，而根 CMakeLists.txt 的 project() 只开了 CXX；这里补开 C，
# 否则生成阶段报 CMAKE_C_COMPILE_OBJECT 未设置。
enable_language(C)

# 测试构建：插件自己把计数（离线块数、全 0 块数、编辑器开关次数等）写成 JSON，给外部的宿主测试脚本读。
# 默认 OFF，发布版必须是 OFF：OFF 时探针的源文件不编进插件，二进制里没有探针代码，也没有环境变量名。说明见 docs/HOST_PROBE.md。
option(MICIRI_HOST_PROBE "测试构建：写宿主探针 JSON（仅供宿主测试，不得发布）" OFF)

include("${CMAKE_CURRENT_LIST_DIR}/MiciriWebView2.cmake")

string(REPLACE "|" ";" _miciri_vst3_categories "${MICIRI_VST3_CATEGORY}")

juce_add_plugin(Miciri
  PRODUCT_NAME "Miciri"
  COMPANY_NAME "${MICIRI_COMPANY}"
  COMPANY_COPYRIGHT "Copyright 2026 Synchain"
  COMPANY_WEBSITE "https://synchain.ca"
  COMPANY_EMAIL "contact@synchain.ca"
  BUNDLE_ID "${MICIRI_BUNDLE_ID}"
  PLUGIN_MANUFACTURER_CODE ${MICIRI_MANUFACTURER_CODE}
  PLUGIN_CODE ${MICIRI_PLUGIN_CODE}
  FORMATS ${MICIRI_PLUGIN_FORMATS}
  VST3_CATEGORIES ${_miciri_vst3_categories}
  AU_MAIN_TYPE kAudioUnitType_Effect
  AU_SANDBOX_SAFE FALSE
  IS_SYNTH FALSE
  NEEDS_MIDI_INPUT FALSE
  NEEDS_MIDI_OUTPUT FALSE
  IS_MIDI_EFFECT FALSE
  COPY_PLUGIN_AFTER_BUILD FALSE
  NEEDS_WEB_BROWSER TRUE
  NEEDS_WEBVIEW2 TRUE)

# macOS：bundle 里的文件都放好之后，最后一步再对整个 bundle 做 ad-hoc 签名。JUCE 给 VST3 签名在前、写 moduleinfo.json 在后，
# 封印少算了这个文件；AU 在不复制到系统目录时根本不签，只有链接器给主程序打的签名。两种在 codesign --verify 下都不过，
# 系统照样能加载，但以后做正式签名和公证会卡住。同一个目标的 POST_BUILD 按添加的先后执行，所以这一段要放在 juce_add_plugin 之后。
# scripts/package.ps1 打包时逐个核对签名，漏签或签完又改了文件就停下。
if(APPLE)
  foreach(_miciri_format IN ITEMS VST3 AU)
    if(TARGET Miciri_${_miciri_format})
      add_custom_command(TARGET Miciri_${_miciri_format} POST_BUILD
        COMMAND codesign --force --sign - --timestamp=none "$<TARGET_BUNDLE_DIR:Miciri_${_miciri_format}>"
        COMMENT "ad-hoc 签名：Miciri ${_miciri_format}"
        VERBATIM)
    endif()
  endforeach()
endif()

# 编辑器一侧的源码清单：编辑器开关测试也编这些（它要自己的 WebView2 链接）。
set(MICIRI_PLUGIN_UI_SOURCES
  "${CMAKE_CURRENT_LIST_DIR}/BridgeBase.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/BridgeSnapshot.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/FallbackPanel.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/MiciriEditor.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/PlatformWebView.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/PlatformWebViewRuntime.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/ResourceProvider.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/StartupText.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/UiDefaultsStore.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/WebViewHost.cpp")
# macOS 一侧的 Objective-C++。和 JUCE 自己的 .mm 模块一样由 C++ 编译器按扩展名编（没有另开 OBJCXX 语言，也没有开 ARC）；
# WebKit 与 Cocoa 框架由 juce_gui_extra、juce_gui_basics 带进来。
if(APPLE)
  list(APPEND MICIRI_PLUGIN_UI_SOURCES "${CMAKE_CURRENT_LIST_DIR}/PlatformWebViewMac.mm")
endif()
set_property(GLOBAL PROPERTY MICIRI_PLUGIN_UI_SOURCES "${MICIRI_PLUGIN_UI_SOURCES}")

target_sources(Miciri PRIVATE
  ${MICIRI_PLUGIN_UI_SOURCES}
  "${CMAKE_CURRENT_LIST_DIR}/MiciriProcessor.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/PluginEntry.cpp")
target_include_directories(Miciri PRIVATE "${CMAKE_CURRENT_LIST_DIR}")
target_link_libraries(Miciri PRIVATE
  miciri_core
  miciri_session
  juce::juce_audio_processors
  juce::juce_data_structures
  juce::juce_gui_extra)
target_compile_definitions(Miciri PUBLIC ${MICIRI_PLUGIN_DEFINITIONS})
if(MICIRI_HOST_PROBE)
  message(STATUS "MICIRI_HOST_PROBE=ON：这是宿主测试构建，不要发布")
  target_sources(Miciri PRIVATE "${CMAKE_CURRENT_LIST_DIR}/HostProbe.cpp" "${CMAKE_CURRENT_LIST_DIR}/HostProbeScript.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/HostProbeRunner.cpp")
  target_compile_definitions(Miciri PRIVATE MICIRI_HOST_PROBE=1)
endif()

# JUCE 的前端桥脚本：页面里的 bridge.js 在真实宿主中按页面根下的 js/juce/index.js 取它。文件不进本仓，
# 配置期从 JUCE 检出里复制到构建目录，按同样的扁平名编进二进制，ResourceProvider 照常按页面路径提供。
# index.js 第一行就 import 同目录的 check_native_interop.js：少了它整个模块加载失败，页面的桥调用一个都发不出去，
# 所以两个文件一起复制（tests/plugin/frontend_resource_test.cpp 逐个核对编进来的脚本的相对 import 都能取到，
# 由 ctest 的 plugin_editor_open_close 运行）。
# stage_dir 是构建目录里的暂存目录，复制后的文件路径列表写进 out_var。测试也用这个函数，保证两边是同一份映射。
# 常量放在函数里：函数在调用者的作用域里运行，tests/ 下调用时看不到本目录的变量。
function(miciri_stage_juce_frontend stage_dir out_var)
  set(_src_dir "modules/juce_gui_extra/native/javascript")
  set(_staged)
  foreach(_name IN ITEMS index.js check_native_interop.js)
    set(_src "${_miciri_juce_dir}/${_src_dir}/${_name}")
    if(NOT EXISTS "${_src}" OR IS_DIRECTORY "${_src}")
      message(FATAL_ERROR "找不到 JUCE 的前端桥脚本 ${_src_dir}/${_name}（JUCE_PATH 要指向 JUCE 8.0.8 的检出）")
    endif()
    string(REPLACE "/" "__" _flat "js/juce/${_name}")
    configure_file("${_src}" "${stage_dir}/${_flat}" COPYONLY)
    list(APPEND _staged "${stage_dir}/${_flat}")
  endforeach()
  set(${out_var} "${_staged}" PARENT_SCOPE)
endfunction()

set(_web_root "${CMAKE_SOURCE_DIR}/web")
set(_web_stage "${CMAKE_CURRENT_BINARY_DIR}/web-assets")
file(GLOB_RECURSE _web_files CONFIGURE_DEPENDS RELATIVE "${_web_root}"
  "${_web_root}/app/*" "${_web_root}/shared/*" "${_web_root}/i18n/*" "${_web_root}/fonts/*")
set(_web_staged)
foreach(_rel IN LISTS _web_files)
  if(NOT _rel MATCHES "\\.(html|js|mjs|css|json|png|svg|woff2)$" OR _rel MATCHES "\\.(test|spec)\\.")
    continue()
  endif()
  string(REPLACE "/" "__" _flat "${_rel}")
  configure_file("${_web_root}/${_rel}" "${_web_stage}/${_flat}" COPYONLY)
  list(APPEND _web_staged "${_web_stage}/${_flat}")
endforeach()
if(_web_staged)
  miciri_stage_juce_frontend("${_web_stage}" _juce_frontend)
  list(APPEND _web_staged "${_juce_frontend}")
  juce_add_binary_data(MiciriWebData
    NAMESPACE MiciriWebData
    HEADER_NAME MiciriWebData.h
    SOURCES ${_web_staged})
  target_link_libraries(Miciri PRIVATE MiciriWebData)
  target_compile_definitions(Miciri PRIVATE MICIRI_HAVE_WEB_ASSETS=1)
endif()

miciri_target_warnings(Miciri PRIVATE)
miciri_warnings_as_errors(Miciri)
