/*
 * vinyltrack-backup: the program launchd runs for the nightly backup (#162).
 *
 * macOS privacy protection blocks background jobs from writing to removable
 * volumes, so the job needs Full Disk Access. That access belongs to the
 * process launchd starts, and the processes it starts inherit it. Granting it
 * to this tiny program, rather than to /bin/bash, means no other bash script
 * on the Mac gains anything.
 *
 * - It starts backup.sh as a child and waits. It must never exec itself into
 *   bash: the process launchd started would then *be* bash, and the grant
 *   would not apply.
 * - It takes no arguments and runs one fixed, root-owned script, so it can't
 *   be used to run anything else with that access.
 *
 * Build and install on the Mac (docs/hosting-maintenance.md, Backups):
 *   cc -Wall -Wextra -Werror -O2 -o vinyltrack-backup vinyltrack-backup.c
 * A rebuild changes the binary, so Full Disk Access must be granted again.
 */
#include <errno.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>

#ifndef BACKUP_SCRIPT
#define BACKUP_SCRIPT "/usr/local/libexec/vinyltrack/backup.sh"
#endif
#define BASH "/bin/bash"

extern char **environ;

int main(int argc, char **argv) {
  (void)argv;
  if (argc != 1) {
    fprintf(stderr, "vinyltrack-backup: takes no arguments\n");
    return 64; /* EX_USAGE */
  }

  char *child_argv[] = {BASH, BACKUP_SCRIPT, NULL};
  pid_t pid;
  int err = posix_spawn(&pid, BASH, NULL, NULL, child_argv, environ);
  if (err != 0) {
    fprintf(stderr, "vinyltrack-backup: cannot start %s: %s\n", BASH, strerror(err));
    return 71; /* EX_OSERR */
  }

  int status;
  while (waitpid(pid, &status, 0) < 0) {
    if (errno != EINTR) {
      perror("vinyltrack-backup: waitpid");
      return 71;
    }
  }
  if (WIFEXITED(status)) return WEXITSTATUS(status);
  return 128 + (WIFSIGNALED(status) ? WTERMSIG(status) : 0);
}
