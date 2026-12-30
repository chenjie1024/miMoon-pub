// 子任务状态：待办 / 进行中 / 完成 的玻璃分段标签。
(function () {
  const { computed } = Vue;
  const options = [
    { value: 'todo', label: '待办' },
    { value: 'doing', label: '进行中' },
    { value: 'done', label: '完成' },
  ];
  let groupSeq = 0;

  const SubtaskStatusSelector = {
    props: {
      modelValue: { type: String, default: 'todo' },
    },
    emits: ['select'],
    template: `
      <div
        class="mi-priority mi-subtask-status compact"
        :data-value="current"
        role="radiogroup"
        aria-label="子任务状态"
      >
        <template v-for="option in options" :key="option.value">
          <input
            :id="groupId + '-' + option.value"
            type="radio"
            :name="groupId"
            :value="option.value"
            :checked="current === option.value"
            @change="select(option.value)"
          />
          <label
            :for="groupId + '-' + option.value"
            :class="'option-' + option.value"
          >{{ option.label }}</label>
        </template>
        <span class="mi-priority-glider" aria-hidden="true"></span>
      </div>
    `,
    setup(props, { emit }) {
      groupSeq += 1;
      const groupId = 'mi-subtask-status-' + groupSeq;
      const current = computed(() => {
        if (props.modelValue === 'done') return 'done';
        if (props.modelValue === 'doing') return 'doing';
        return 'todo';
      });

      // 选择子任务状态并通知父级。
      function select(value) {
        if (value === current.value) return;
        emit('select', value);
      }

      return { options, groupId, current, select };
    },
  };

  window.MiSubtaskStatusSelector = SubtaskStatusSelector;
})();
