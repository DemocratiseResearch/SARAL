package pipeline

import (
	"strings"
	"testing"

	"github.com/saral/script-gen/internal/config"
)

func TestPodcastPromptIncludesOutputLanguage(t *testing.T) {
	prompts := config.PromptConfig{
		Podcast: config.PodcastPromptConfig{
			System:       "Create a conversational podcast.",
			Schema:       map[string]string{"type": "object"},
			Instructions: []string{"Use two speakers."},
		},
	}

	locales := []string{"de-DE", "fr-FR", "es-ES", "it-IT", "ru-RU", "ar", "pt-BR", "hi-IN"}

	for _, locale := range locales {
		t.Run(locale, func(t *testing.T) {
			prompt := podcastPrompt("Test title", "Test author", "Test paper content", locale, "", prompts)

			if !strings.Contains(prompt, `locale code "`+locale+`"`) {
				t.Errorf("prompt does not contain selected locale %q", locale)
			}
			if !strings.Contains(prompt, "Generate all dialogue spoken by both hosts") {
				t.Error("prompt is missing the output-language instruction")
			}
			if !strings.Contains(prompt, `"type":"object"`) {
				t.Error("prompt is missing the JSON schema")
			}
			if !strings.Contains(prompt, "Test title") || !strings.Contains(prompt, "Test author") {
				t.Error("prompt is missing title or author metadata")
			}
			if !strings.Contains(prompt, "Test paper content") {
				t.Error("prompt is missing the paper text")
			}
		})
	}
}
