package main

import "testing"

func TestNormalizeLang(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		// Existing languages must remain unchanged.
		{"english", "en-IN"},
		{"hindi", "hi-IN"},
		{"bengali", "bn-IN"},
		{"tamil", "ta-IN"},
		{"manipuri", "mni-IN"},
		{"portuguese", "pt-BR"},
		{"Portuguese (Portugal)", "pt-PT"},

		// Existing BCP-47 inputs must continue working.
		{"hi-IN", "hi-IN"},
		{"pt-BR", "pt-BR"},
		{"pt-PT", "pt-PT"},

		// New international languages.
		{"german", "de-DE"},
		{"french", "fr-FR"},
		{"spanish", "es-ES"},
		{"italian", "it-IT"},
		{"russian", "ru-RU"},
		{"arabic", "ar"},

		// New BCP-47 inputs.
		{"de-DE", "de-DE"},
		{"fr-FR", "fr-FR"},
		{"es-ES", "es-ES"},
		{"it-IT", "it-IT"},
		{"ru-RU", "ru-RU"},
		{"ar", "ar"},

		// Empty input retains the existing default.
		{"", "en-IN"},
	}

	for _, tt := range tests {
		t.Run(tt.input, func(t *testing.T) {
			got := normalizeLang(tt.input)
			if got != tt.expected {
				t.Errorf("normalizeLang(%q) = %q, want %q",
					tt.input, got, tt.expected)
			}
		})
	}
}
