export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      crypto_payments: {
        Row: {
          amount_usd: number
          chain: string
          created_at: string
          id: string
          plan: Database["public"]["Enums"]["credit_tier"]
          recipient: string
          tx_hash: string
          user_id: string
          wallet_address: string | null
        }
        ComputedFields: never
        Insert: {
          amount_usd: number
          chain: string
          created_at?: (string) | undefined
          id?: (string) | undefined
          plan: Database["public"]["Enums"]["credit_tier"]
          recipient: string
          tx_hash: string
          user_id: string
          wallet_address?: (string | null) | undefined
        }
        Update: {
          amount_usd?: (number) | undefined
          chain?: (string) | undefined
          created_at?: (string) | undefined
          id?: (string) | undefined
          plan?: (Database["public"]["Enums"]["credit_tier"]) | undefined
          recipient?: (string) | undefined
          tx_hash?: (string) | undefined
          user_id?: (string) | undefined
          wallet_address?: (string | null) | undefined
        }
        Relationships: []
      }
      skills_documents: {
        Row: {
          category: string | null
          content: string
          created_at: string
          embedding: string | null
          id: string
          is_public: boolean
          metadata: NonNullable<Json>
          source: string | null
          title: string
          updated_at: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          category?: (string | null) | undefined
          content: string
          created_at?: (string) | undefined
          embedding?: (string | null) | undefined
          id?: (string) | undefined
          is_public?: (boolean) | undefined
          metadata?: (NonNullable<Json>) | undefined
          source?: (string | null) | undefined
          title: string
          updated_at?: (string) | undefined
          url?: (string | null) | undefined
        }
        Update: {
          category?: (string | null) | undefined
          content?: (string) | undefined
          created_at?: (string) | undefined
          embedding?: (string | null) | undefined
          id?: (string) | undefined
          is_public?: (boolean) | undefined
          metadata?: (NonNullable<Json>) | undefined
          source?: (string | null) | undefined
          title?: (string) | undefined
          updated_at?: (string) | undefined
          url?: (string | null) | undefined
        }
        Relationships: []
      }
      uap_sightings: {
        Row: {
          category: string | null
          created_at: string | null
          date_reported: string | null
          description: string | null
          id: string
          lat: number | null
          location: string
          lon: number | null
          severity: string | null
          source: string | null
          source_url: string | null
          type: string | null
        }
        ComputedFields: never
        Insert: {
          category?: (string | null) | undefined
          created_at?: (string | null) | undefined
          date_reported?: (string | null) | undefined
          description?: (string | null) | undefined
          id?: (string) | undefined
          lat?: (number | null) | undefined
          location: string
          lon?: (number | null) | undefined
          severity?: (string | null) | undefined
          source?: (string | null) | undefined
          source_url?: (string | null) | undefined
          type?: (string | null) | undefined
        }
        Update: {
          category?: (string | null) | undefined
          created_at?: (string | null) | undefined
          date_reported?: (string | null) | undefined
          description?: (string | null) | undefined
          id?: (string) | undefined
          lat?: (number | null) | undefined
          location?: (string) | undefined
          lon?: (number | null) | undefined
          severity?: (string | null) | undefined
          source?: (string | null) | undefined
          source_url?: (string | null) | undefined
          type?: (string | null) | undefined
        }
        Relationships: []
      }
      user_credits: {
        Row: {
          paid_tier: Database["public"]["Enums"]["credit_tier"]
          reset_at: string
          updated_at: string
          used: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          paid_tier?: (Database["public"]["Enums"]["credit_tier"]) | undefined
          reset_at?: (string) | undefined
          updated_at?: (string) | undefined
          used?: (number) | undefined
          user_id: string
        }
        Update: {
          paid_tier?: (Database["public"]["Enums"]["credit_tier"]) | undefined
          reset_at?: (string) | undefined
          updated_at?: (string) | undefined
          used?: (number) | undefined
          user_id?: (string) | undefined
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: (string) | undefined
          id?: (string) | undefined
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: (string) | undefined
          id?: (string) | undefined
          role?: (Database["public"]["Enums"]["app_role"]) | undefined
          user_id?: (string) | undefined
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      consume_credits: {
        Args: { _cost: number; _user_id: string }
        Returns: {
          allowed: boolean
          limit: number
          tier: Database["public"]["Enums"]["credit_tier"]
          used: number
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      match_skills_documents: {
        Args: {
          match_count?: (number) | undefined
          match_threshold?: (number) | undefined
          query_embedding: string
        }
        Returns: {
          category: string
          content: string
          id: string
          metadata: Json
          similarity: number
          source: string
          title: string
          url: string
        }[]
      }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user"
      credit_tier: "registered" | "basic" | "pro" | "quantum"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user"],
      credit_tier: ["registered", "basic", "pro", "quantum"],
    },
  },
} as const
