package config

// Current chat models on SiliconFlow's model plaza. ModelsURL refreshes the
// list at runtime; these carry a default and the vision-capable subset so a
// fresh install has something to pick before the first listing lands.
var (
	siliconFlowModels       = []string{"deepseek-ai/DeepSeek-V4.1-Flash", "deepseek-ai/DeepSeek-V4-Flash", "deepseek-ai/DeepSeek-V4-Pro", "zai-org/GLM-5.3", "zai-org/GLM-5.3-Flash", "Qwen/Qwen3.8-27B", "moonshotai/Kimi-K2.7-Code", "meituan-longcat/LongCat-2.0"}
	siliconFlowVisionModels = []string{"deepseek-ai/DeepSeek-V4.1-Flash", "zai-org/GLM-5.3-Flash", "Qwen/Qwen3.8-27B", "moonshotai/Kimi-K2.7-Code"}
)

var siliconFlowPresets = []ProviderPreset{
	{
		ID:          "siliconflow",
		Vendor:      "siliconflow",
		Relay:       true,
		Label:       "SiliconFlow",
		Description: "SiliconFlow (硅基流动) OpenAI-compatible multi-model gateway.",
		KeyEnv:      "SILICONFLOW_API_KEY",
		Entries: []ProviderEntry{{
			Name:          "siliconflow",
			Kind:          "openai",
			BaseURL:       "https://api.siliconflow.cn/v1",
			ModelsURL:     "https://api.siliconflow.cn/v1/models",
			Models:        siliconFlowModels,
			VisionModels:  siliconFlowVisionModels,
			Default:       "deepseek-ai/DeepSeek-V4.1-Flash",
			APIKeyEnv:     "SILICONFLOW_API_KEY",
			ContextWindow: 1_000_000,
		}},
	},
}
