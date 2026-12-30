// 工作台优先级玻璃分段选择器。
(function () {
  const { computed } = Vue;
  const options = [
    { value: 'low', label: '低' },
    { value: 'normal', label: '中' },
    { value: 'high', label: '高' },
  ];
  let groupSeq = 0;

  const PrioritySelector = {
    props: {
      modelValue: { type: String, default: 'normal' },
      compact: { type: Boolean, default: false },
    },
    emits: ['update:modelValue', 'select'],
    template: `
      <div
        class="mi-priority"
        :class="{ compact }"
        :data-value="current"
        role="radiogroup"
        aria-label="优先级"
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
          <label :for="groupId + '-' + option.value">{{ option.label }}</label>
        </template>
        <span class="mi-priority-glider" aria-hidden="true"></span>
      </div>
    `,
    setup(props, { emit }) {
      groupSeq += 1;
      const groupId = 'mi-priority-' + groupSeq;
      const current = computed(() =>
        options.some((option) => option.value === props.modelValue)
          ? props.modelValue
          : 'normal'
      );

      // 选择优先级并通知父级。
      function select(value) {
        if (value === current.value) return;
        emit('update:modelValue', value);
        emit('select', value);
      }

      return { options, groupId, current, select };
    },
  };

  window.MiPrioritySelector = PrioritySelector;
})();
