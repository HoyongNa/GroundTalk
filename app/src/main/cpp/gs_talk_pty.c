/*
 * GroundTalk v3.26.0 — Native C11 POSIX PTY Engine (`gs_talk_pty.c`)
 *
 * Genuine POSIX pseudo-terminal (`open("/dev/ptmx")` + `grantpt` + `unlockpt` +
 * `ptsname_r` + `fork` + `setsid` + `TIOCSCTTY` + `TIOCSWINSZ` + `SIGINT`)
 * compiled directly into `libgs_talk_core.so` (zero Termux dependency, Play-Protect clean).
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <signal.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

static char **gt_extract_utf8_array(JNIEnv *env, jobjectArray arr, jsize *out_len) {
    if (arr == NULL) {
        *out_len = 0;
        return (char **)calloc(1, sizeof(char *));
    }
    jsize n = (*env)->GetArrayLength(env, arr);
    *out_len = n;
    char **res = (char **)calloc((size_t)n + 1u, sizeof(char *));
    if (res == NULL) return NULL;
    for (jsize i = 0; i < n; i++) {
        jstring jstr = (jstring)(*env)->GetObjectArrayElement(env, arr, i);
        if (jstr != NULL) {
            const char *utf = (*env)->GetStringUTFChars(env, jstr, NULL);
            if (utf != NULL) {
                res[i] = strdup(utf);
                (*env)->ReleaseStringUTFChars(env, jstr, utf);
            }
            (*env)->DeleteLocalRef(env, jstr);
        }
        if (res[i] == NULL) res[i] = strdup("");
    }
    res[n] = NULL;
    return res;
}

static void gt_free_utf8_array(char **arr, jsize n) {
    if (arr == NULL) return;
    for (jsize i = 0; i < n; i++) free(arr[i]);
    free(arr);
}

JNIEXPORT jint JNICALL
Java_ai_groundstudio_talk_TalkNative_ptyCreate(
    JNIEnv *env, jclass cls,
    jstring jcmd, jstring jcwd,
    jobjectArray jargs, jobjectArray jenv,
    jint rows, jint cols, jintArray joutPid
) {
    (void)cls;
    if (jcmd == NULL || joutPid == NULL) return -1;

    const char *cmd_utf = (*env)->GetStringUTFChars(env, jcmd, NULL);
    const char *cwd_utf = (jcwd != NULL) ? (*env)->GetStringUTFChars(env, jcwd, NULL) : NULL;
    if (cmd_utf == NULL) {
        if (cwd_utf != NULL) (*env)->ReleaseStringUTFChars(env, jcwd, cwd_utf);
        return -1;
    }
    char *cmd_copy = strdup(cmd_utf);
    char *cwd_copy = (cwd_utf != NULL) ? strdup(cwd_utf) : NULL;
    (*env)->ReleaseStringUTFChars(env, jcmd, cmd_utf);
    if (cwd_utf != NULL) (*env)->ReleaseStringUTFChars(env, jcwd, cwd_utf);

    jsize argc = 0, envc = 0;
    char **argv = gt_extract_utf8_array(env, jargs, &argc);
    char **envp = gt_extract_utf8_array(env, jenv, &envc);

    int ptm = open("/dev/ptmx", O_RDWR | O_CLOEXEC);
    if (ptm < 0) {
        free(cmd_copy); free(cwd_copy);
        gt_free_utf8_array(argv, argc); gt_free_utf8_array(envp, envc);
        return -1;
    }

    char devname[128];
    if (grantpt(ptm) != 0 || unlockpt(ptm) != 0 || ptsname_r(ptm, devname, sizeof(devname)) != 0) {
        close(ptm); free(cmd_copy); free(cwd_copy);
        gt_free_utf8_array(argv, argc); gt_free_utf8_array(envp, envc);
        return -1;
    }

    struct termios tios;
    if (tcgetattr(ptm, &tios) == 0) {
        tios.c_iflag |= IUTF8;
        tios.c_iflag &= ~(IXON | IXOFF);
        tcsetattr(ptm, TCSANOW, &tios);
    }

    struct winsize sz;
    memset(&sz, 0, sizeof(sz));
    sz.ws_row = (unsigned short)(rows > 0 ? rows : 24);
    sz.ws_col = (unsigned short)(cols > 0 ? cols : 80);
    (void)ioctl(ptm, TIOCSWINSZ, &sz);

    pid_t pid = fork();
    if (pid < 0) {
        close(ptm); free(cmd_copy); free(cwd_copy);
        gt_free_utf8_array(argv, argc); gt_free_utf8_array(envp, envc);
        return -1;
    }

    if (pid == 0) {
        sigset_t unblk;
        sigfillset(&unblk);
        sigprocmask(SIG_UNBLOCK, &unblk, NULL);

        close(ptm);
        setsid();
        int pts = open(devname, O_RDWR);
        if (pts < 0) _exit(126);
        (void)ioctl(pts, TIOCSCTTY, 0);
        (void)ioctl(pts, TIOCSWINSZ, &sz);

        dup2(pts, STDIN_FILENO);
        dup2(pts, STDOUT_FILENO);
        dup2(pts, STDERR_FILENO);
        if (pts > STDERR_FILENO) close(pts);

        if (cwd_copy != NULL && cwd_copy[0] != '\0') {
            if (chdir(cwd_copy) != 0) { /* ignore */ }
        }
        execve(cmd_copy, argv, envp);
        _exit(127);
    }

    jint out_pid = (jint)pid;
    (*env)->SetIntArrayRegion(env, joutPid, 0, 1, &out_pid);
    free(cmd_copy); free(cwd_copy);
    gt_free_utf8_array(argv, argc); gt_free_utf8_array(envp, envc);
    return (jint)ptm;
}

JNIEXPORT void JNICALL
Java_ai_groundstudio_talk_TalkNative_ptyResize(JNIEnv *env, jclass cls, jint fd, jint rows, jint cols) {
    (void)env; (void)cls;
    if (fd < 0) return;
    struct winsize sz;
    memset(&sz, 0, sizeof(sz));
    sz.ws_row = (unsigned short)(rows > 0 ? rows : 24);
    sz.ws_col = (unsigned short)(cols > 0 ? cols : 80);
    (void)ioctl((int)fd, TIOCSWINSZ, &sz);
}

JNIEXPORT void JNICALL
Java_ai_groundstudio_talk_TalkNative_ptySendSignal(JNIEnv *env, jclass cls, jint pid, jint sig) {
    (void)env; (void)cls;
    if (pid > 0) {
        kill((pid_t)(-pid), (int)sig);
        kill((pid_t)pid, (int)sig);
    }
}

JNIEXPORT jint JNICALL
Java_ai_groundstudio_talk_TalkNative_ptyWaitPid(JNIEnv *env, jclass cls, jint pid) {
    (void)env; (void)cls;
    if (pid <= 0) return 0;
    int status = 0;
    while (waitpid((pid_t)pid, &status, 0) < 0) {
        if (errno != EINTR) return -1;
    }
    if (WIFEXITED(status)) return (jint)WEXITSTATUS(status);
    if (WIFSIGNALED(status)) return (jint)(-WTERMSIG(status));
    return 0;
}

JNIEXPORT void JNICALL
Java_ai_groundstudio_talk_TalkNative_ptyCloseFd(JNIEnv *env, jclass cls, jint fd) {
    (void)env; (void)cls;
    if (fd >= 0) close((int)fd);
}
