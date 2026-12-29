/* A standalone Android process keeps Node and its N-API addons in one linker
 * namespace. Only the installed native directory is on the search path. */
extern void *dlopen(const char *, int);
extern void *dlsym(void *, const char *);
extern int prctl(int, ...);
extern int getppid(void);

int main(int argc, char **argv) {
    if (prctl(1 /* PR_SET_PDEATHSIG */, 9, 0, 0, 0) || getppid() == 1) return 2;
#if defined(__LP64__)
    int flags = 0x102; /* Android RTLD_GLOBAL | RTLD_NOW */
#else
    int flags = 2; /* Android 32-bit RTLD_GLOBAL, NOW is zero */
#endif
    void *node = dlopen("libnode.so", flags);
    if (!node) return 3;
    int (*start)(int, char **) = dlsym(node, "_ZN4node5StartEiPPc");
    return start ? start(argc, argv) : 4;
}
