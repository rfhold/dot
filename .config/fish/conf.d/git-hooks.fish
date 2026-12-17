# Environment config takes precedence over repository and worktree config.
set -l index 0
if set -q GIT_CONFIG_COUNT
    set index $GIT_CONFIG_COUNT
end
set -gx GIT_CONFIG_KEY_$index core.hooksPath
set -gx GIT_CONFIG_VALUE_$index "$HOME/.githooks"
set -gx GIT_CONFIG_COUNT (math "$index + 1")
