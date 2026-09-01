export const formLogicFn = () => {
  window.formData = function () {
    return {
      input: '',
      showAdvanced: false,
      selectedRules: [],
      selectedPredefinedRule: 'balanced',
      subconverterCopied: false,
      groupByCountry: false,
      includeAutoSelect: true,
      enableClashUI: false,
      externalController: '',
      externalUiDownloadUrl: '',
      customUA: '',
      loading: false,
      generatedLinks: null,
      processingText: '',
      convertText: '',

      init() {
        const translations = window.APP_TRANSLATIONS || {};
        this.processingText = translations.processing || '处理中...';
        this.convertText = translations.convert || '转换';

        this.input = localStorage.getItem('inputTextarea') || '';
        this.showAdvanced = localStorage.getItem('advancedToggle') === 'true';
        this.groupByCountry = localStorage.getItem('groupByCountry') === 'true';
        this.includeAutoSelect = localStorage.getItem('includeAutoSelect') !== 'false';
        this.enableClashUI = localStorage.getItem('enableClashUI') === 'true';
        this.externalController = localStorage.getItem('externalController') || '';
        this.externalUiDownloadUrl = localStorage.getItem('externalUiDownloadUrl') || '';
        this.customUA = localStorage.getItem('userAgent') || '';
        this.applyPredefinedRule();

        this.$watch('input', (value) => localStorage.setItem('inputTextarea', value));
        this.$watch('showAdvanced', (value) => localStorage.setItem('advancedToggle', value));
        this.$watch('groupByCountry', (value) => localStorage.setItem('groupByCountry', value));
        this.$watch('includeAutoSelect', (value) => localStorage.setItem('includeAutoSelect', value));
        this.$watch('enableClashUI', (value) => localStorage.setItem('enableClashUI', value));
        this.$watch('externalController', (value) => localStorage.setItem('externalController', value));
        this.$watch('externalUiDownloadUrl', (value) => localStorage.setItem('externalUiDownloadUrl', value));
        this.$watch('customUA', (value) => localStorage.setItem('userAgent', value));
      },

      applyPredefinedRule() {
        if (this.selectedPredefinedRule === 'custom') return;
        const rules = window.PREDEFINED_RULE_SETS;
        if (rules && rules[this.selectedPredefinedRule]) {
          this.selectedRules = rules[this.selectedPredefinedRule];
        }
      },

      converterBasePath() {
        const basePath = window.APP_BASE_PATH || '';
        return basePath === '/' ? '' : basePath.replace(/\/$/, '');
      },

      getSubconverterUrl() {
        const params = new URLSearchParams();
        if (this.selectedPredefinedRule && this.selectedPredefinedRule !== 'custom') {
          params.append('selectedRules', this.selectedPredefinedRule);
        } else {
          params.append('selectedRules', JSON.stringify(this.selectedRules));
        }

        try {
          const customRulesInput = document.querySelector('input[name="customRules"]');
          const customRules = customRulesInput?.value ? JSON.parse(customRulesInput.value) : [];
          if (Array.isArray(customRules) && customRules.length > 0) {
            params.append('customRules', JSON.stringify(customRules));
          }
        } catch { }

        if (!this.includeAutoSelect) params.append('include_auto_select', 'false');
        if (this.groupByCountry) params.append('group_by_country', 'true');
        if (window.APP_LANG && window.APP_LANG !== 'zh-CN') params.append('lang', window.APP_LANG);

        return `${window.location.origin}${this.converterBasePath()}/subconverter?${params}`;
      },

      copySubconverterUrl() {
        navigator.clipboard?.writeText(this.getSubconverterUrl()).then(() => {
          this.subconverterCopied = true;
          setTimeout(() => { this.subconverterCopied = false; }, 2000);
        }).catch(() => {});
      },

      clearAll() {
        if (!confirm(window.APP_TRANSLATIONS?.confirmClearAll || '确定要清除所有内容吗？')) return;
        this.input = '';
        this.generatedLinks = null;
        window.dispatchEvent(new CustomEvent('custom-rules-clear'));
      },

      async submitForm() {
        if (!this.input.trim()) return;
        this.loading = true;
        try {
          const customRulesInput = document.querySelector('input[name="customRules"]');
          const customRules = customRulesInput?.value ? JSON.parse(customRulesInput.value) : [];
          const params = new URLSearchParams({
            config: this.input,
            ua: this.customUA,
            selectedRules: JSON.stringify(this.selectedRules),
            customRules: JSON.stringify(customRules)
          });

          if (this.groupByCountry) params.append('group_by_country', 'true');
          if (!this.includeAutoSelect) params.append('include_auto_select', 'false');
          if (this.enableClashUI) params.append('enable_clash_ui', 'true');
          if (this.externalController) params.append('external_controller', this.externalController);
          if (this.externalUiDownloadUrl) params.append('external_ui_download_url', this.externalUiDownloadUrl);

          const base = `${window.location.origin}${this.converterBasePath()}`;
          const query = params.toString();
          this.generatedLinks = {
            xray: `${base}/xray?${query}`,
            singbox: `${base}/singbox?${query}`,
            clash: `${base}/clash?${query}`,
            surge: `${base}/surge?${query}`
          };

          setTimeout(() => {
            document.querySelector('.mt-12')?.scrollIntoView({ behavior: 'smooth' });
          }, 100);
        } catch (error) {
          console.error('Error generating links:', error);
          alert(window.APP_TRANSLATIONS?.errorGeneratingLinks || '生成链接时出错');
        } finally {
          this.loading = false;
        }
      }
    };
  };
};
