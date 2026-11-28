<template>
  <div class="runner-backdrop" aria-hidden="true">
    <svg
      class="runner-svg-layer"
      viewBox="0 0 1200 480"
      preserveAspectRatio="xMidYMid slice"
    >
      <!-- Sculpted Continuous Silhouette 1 (Lead Runner) -->
      <g transform="translate(830, 58) scale(1.95)" fill="currentColor">
        <circle cx="126" cy="27" r="11" />
        <path
          d="M 114 40
             Q 106 42 100 47
             L 78 60
             Q 67 68 56 75
             Q 52 78 56 81
             Q 60 83 66 78
             L 83 65
             L 97 56
             L 89 88
             Q 86 96 80 103
             L 58 123
             L 29 152
             Q 23 158 28 163
             Q 33 166 40 159
             L 68 131
             Q 75 125 84 115
             L 97 104
             L 120 119
             Q 125 123 126 130
             L 130 160
             Q 131 168 143 168
             Q 149 168 147 162
             Q 145 158 139 156
             L 137 123
             Q 137 113 128 106
             L 111 94
             L 118 62
             L 136 69
             Q 143 72 148 66
             L 158 51
             Q 162 46 157 43
             Q 153 41 149 46
             L 140 58
             L 124 47
             Q 120 42 114 40 Z"
        />
      </g>

      <!-- Sculpted Continuous Silhouette 2 (Second Runner) -->
      <g transform="translate(615, 118) scale(1.55)" fill="currentColor" opacity="0.65">
        <circle cx="126" cy="27" r="11" />
        <path
          d="M 114 40
             Q 106 42 100 47
             L 78 60
             Q 67 68 56 75
             Q 52 78 56 81
             Q 60 83 66 78
             L 83 65
             L 97 56
             L 89 88
             Q 86 96 80 103
             L 58 123
             L 29 152
             Q 23 158 28 163
             Q 33 166 40 159
             L 68 131
             Q 75 125 84 115
             L 97 104
             L 120 119
             Q 125 123 126 130
             L 130 160
             Q 131 168 143 168
             Q 149 168 147 162
             Q 145 158 139 156
             L 137 123
             Q 137 113 128 106
             L 111 94
             L 118 62
             L 136 69
             Q 143 72 148 66
             L 158 51
             Q 162 46 157 43
             Q 153 41 149 46
             L 140 58
             L 124 47
             Q 120 42 114 40 Z"
        />
      </g>

      <!-- Subtle Kinetic Motion Ribbons Behind Runners -->
      <g stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.45">
        <line x1="560" y1="186" x2="670" y2="186" />
        <line x1="520" y1="212" x2="640" y2="212" />
        <line x1="760" y1="138" x2="885" y2="138" />
        <line x1="735" y1="168" x2="860" y2="168" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.runner-backdrop {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
  color: rgba(74, 222, 128, 0.085);
}

.runner-svg-layer {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
