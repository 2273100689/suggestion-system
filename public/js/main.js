// 职工意见建议征集系统 - 前端公共脚本
(function() {
  'use strict';

  // 自动消失的提示
  document.querySelectorAll('.alert-success, .alert-error').forEach(function(el) {
    if (!el.classList.contains('persist')) {
      setTimeout(function() {
        el.style.transition = 'opacity 0.5s';
        el.style.opacity = '0';
        setTimeout(function() { el.style.display = 'none'; }, 500);
      }, 5000);
    }
  });

  // 表单防重复提交
  document.querySelectorAll('form').forEach(function(form) {
    form.addEventListener('submit', function() {
      var btn = form.querySelector('button[type="submit"]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '提交中...';
      }
    });
  });

  console.log('🏭 意见建议征集系统已加载');
})();
