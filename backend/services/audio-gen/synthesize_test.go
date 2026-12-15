package main

import "testing"

func TestIsGeminiLang(t *testing.T) {
	tests := []struct {
		lang string
		want bool
	}{
		{"pt-BR", true},
		{"pt-PT", true},
		{"pt", true},
		{"de-DE", true},
		{"fr-FR", true},
		{"es-ES", true},
		{"it-IT", true},
		{"ru-RU", true},
		{"ar", true},

		// Existing Indic languages must retain their providers.
		{"en-IN", false},
		{"hi-IN", false},
		{"bn-IN", false},
		{"mni-IN", false},
		{"as-IN", false},

		{"unknown", false},
		{"", false},
	}

	for _, tt := range tests {
		t.Run(tt.lang, func(t *testing.T) {
			got := isGeminiLang(tt.lang)
			if got != tt.want {
				t.Errorf("isGeminiLang(%q) = %v, want %v",
					tt.lang, got, tt.want)
			}
		})
	}
}
