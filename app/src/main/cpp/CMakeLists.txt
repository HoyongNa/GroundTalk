cmake_minimum_required(VERSION 3.22.1)
project("gs_talk_core" C)

add_library(gs_talk_core SHARED
    talk_jni.c
    gs_talk_pty.c
    ../../../../packages/pkg_talk_crypto_core/gs_talk_core.c
)

target_include_directories(gs_talk_core PRIVATE
    ../../../../packages/pkg_talk_crypto_core
)

target_link_libraries(gs_talk_core m)
target_link_options(gs_talk_core PRIVATE "-Wl,-z,max-page-size=16384")
