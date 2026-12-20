export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      accommodation: {
        Row: {
          address: string | null
          city: string | null
          country: string | null
          created_at: string
          id: string
          name: string
          notes: string | null
          organization_id: string
          source_id: string | null
          timezone: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          city?: string | null
          country?: string | null
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          organization_id: string
          source_id?: string | null
          timezone?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          city?: string | null
          country?: string | null
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          organization_id?: string
          source_id?: string | null
          timezone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "accommodation_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accommodation_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      accommodation_booking: {
        Row: {
          accommodation_id: string
          check_in_local: string | null
          check_out_local: string | null
          confirmation_code: string | null
          created_at: string
          day_id: string
          id: string
          notes: string | null
          organization_id: string
          room_count: number | null
          source_id: string | null
          updated_at: string
          visibility: Database["public"]["Enums"]["visibility"]
        }
        Insert: {
          accommodation_id: string
          check_in_local?: string | null
          check_out_local?: string | null
          confirmation_code?: string | null
          created_at?: string
          day_id: string
          id?: string
          notes?: string | null
          organization_id: string
          room_count?: number | null
          source_id?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["visibility"]
        }
        Update: {
          accommodation_id?: string
          check_in_local?: string | null
          check_out_local?: string | null
          confirmation_code?: string | null
          created_at?: string
          day_id?: string
          id?: string
          notes?: string | null
          organization_id?: string
          room_count?: number | null
          source_id?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "accommodation_booking_accommodation_id_fkey"
            columns: ["accommodation_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "accommodation"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "accommodation_booking_day_id_fkey"
            columns: ["day_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "day"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "accommodation_booking_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accommodation_booking_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      accommodation_booking_person: {
        Row: {
          accommodation_booking_id: string
          created_at: string
          id: string
          notes: string | null
          organization_id: string
          person_id: string
          room: string | null
          source_id: string | null
          updated_at: string
        }
        Insert: {
          accommodation_booking_id: string
          created_at?: string
          id?: string
          notes?: string | null
          organization_id: string
          person_id: string
          room?: string | null
          source_id?: string | null
          updated_at?: string
        }
        Update: {
          accommodation_booking_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          organization_id?: string
          person_id?: string
          room?: string | null
          source_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "accommodation_booking_person_booking_fkey"
            columns: ["accommodation_booking_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "accommodation_booking"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "accommodation_booking_person_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accommodation_booking_person_person_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "accommodation_booking_person_source_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      act: {
        Row: {
          created_at: string
          id: string
          name: string
          organization_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "act_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
        ]
      }
      changeset: {
        Row: {
          applied_at: string | null
          applied_by: string | null
          correction_id: string | null
          created_at: string
          id: string
          organization_id: string
          refused: Json
          revises_id: string | null
          source_id: string
          status: Database["public"]["Enums"]["changeset_status"]
          updated_at: string
        }
        Insert: {
          applied_at?: string | null
          applied_by?: string | null
          correction_id?: string | null
          created_at?: string
          id?: string
          organization_id: string
          refused?: Json
          revises_id?: string | null
          source_id: string
          status?: Database["public"]["Enums"]["changeset_status"]
          updated_at?: string
        }
        Update: {
          applied_at?: string | null
          applied_by?: string | null
          correction_id?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          refused?: Json
          revises_id?: string | null
          source_id?: string
          status?: Database["public"]["Enums"]["changeset_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "changeset_applied_by_fkey"
            columns: ["applied_by", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "changeset_correction_id_fkey"
            columns: ["correction_id", "source_id"]
            isOneToOne: false
            referencedRelation: "correction"
            referencedColumns: ["id", "source_id"]
          },
          {
            foreignKeyName: "changeset_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "changeset_revises_id_fkey"
            columns: ["revises_id", "source_id"]
            isOneToOne: false
            referencedRelation: "changeset"
            referencedColumns: ["id", "source_id"]
          },
          {
            foreignKeyName: "changeset_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      changeset_item: {
        Row: {
          applied_at: string | null
          applied_id: string | null
          changeset_id: string
          created_at: string
          id: string
          operation: Database["public"]["Enums"]["changeset_operation"]
          organization_id: string
          proposed: Json
          sort_order: number
          source_quote: string | null
          status: Database["public"]["Enums"]["changeset_item_status"]
          target: Database["public"]["Enums"]["changeset_target"]
          target_id: string | null
          unsure: boolean
          updated_at: string
        }
        Insert: {
          applied_at?: string | null
          applied_id?: string | null
          changeset_id: string
          created_at?: string
          id?: string
          operation: Database["public"]["Enums"]["changeset_operation"]
          organization_id: string
          proposed: Json
          sort_order?: number
          source_quote?: string | null
          status?: Database["public"]["Enums"]["changeset_item_status"]
          target: Database["public"]["Enums"]["changeset_target"]
          target_id?: string | null
          unsure?: boolean
          updated_at?: string
        }
        Update: {
          applied_at?: string | null
          applied_id?: string | null
          changeset_id?: string
          created_at?: string
          id?: string
          operation?: Database["public"]["Enums"]["changeset_operation"]
          organization_id?: string
          proposed?: Json
          sort_order?: number
          source_quote?: string | null
          status?: Database["public"]["Enums"]["changeset_item_status"]
          target?: Database["public"]["Enums"]["changeset_target"]
          target_id?: string | null
          unsure?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "changeset_item_changeset_id_fkey"
            columns: ["changeset_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "changeset"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "changeset_item_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
        ]
      }
      correction: {
        Row: {
          content: string
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          source_id: string
          tour_id: string
        }
        Insert: {
          content: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          source_id: string
          tour_id: string
        }
        Update: {
          content?: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          source_id?: string
          tour_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "correction_created_by_fkey"
            columns: ["created_by", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "correction_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "correction_source_id_fkey"
            columns: ["source_id", "tour_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "tour_id"]
          },
          {
            foreignKeyName: "correction_tour_id_fkey"
            columns: ["tour_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "tour"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      day: {
        Row: {
          city: string | null
          country: string | null
          created_at: string
          date: string
          day_type: Database["public"]["Enums"]["day_type"]
          id: string
          leg: string | null
          notes: string | null
          organization_id: string
          source_id: string | null
          timezone: string
          tour_id: string
          updated_at: string
          venue_id: string | null
        }
        Insert: {
          city?: string | null
          country?: string | null
          created_at?: string
          date: string
          day_type?: Database["public"]["Enums"]["day_type"]
          id?: string
          leg?: string | null
          notes?: string | null
          organization_id: string
          source_id?: string | null
          timezone: string
          tour_id: string
          updated_at?: string
          venue_id?: string | null
        }
        Update: {
          city?: string | null
          country?: string | null
          created_at?: string
          date?: string
          day_type?: Database["public"]["Enums"]["day_type"]
          id?: string
          leg?: string | null
          notes?: string | null
          organization_id?: string
          source_id?: string | null
          timezone?: string
          tour_id?: string
          updated_at?: string
          venue_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "day_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "day_tour_id_fkey"
            columns: ["tour_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "tour"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "day_venue_id_fkey"
            columns: ["venue_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "venue"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      day_view: {
        Row: {
          day_id: string
          organization_id: string
          person_id: string
          viewed_at: string
        }
        Insert: {
          day_id: string
          organization_id: string
          person_id: string
          viewed_at?: string
        }
        Update: {
          day_id?: string
          organization_id?: string
          person_id?: string
          viewed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "day_view_day_id_fkey"
            columns: ["day_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "day"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "day_view_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_view_person_id_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      event: {
        Row: {
          created_at: string
          day_id: string
          day_offset: number
          ends_at_local: string | null
          id: string
          kind: Database["public"]["Enums"]["event_kind"] | null
          location: string | null
          notes: string | null
          organization_id: string
          sort_order: number
          source_id: string | null
          starts_at_local: string | null
          timezone: string | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          day_id: string
          day_offset?: number
          ends_at_local?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["event_kind"] | null
          location?: string | null
          notes?: string | null
          organization_id: string
          sort_order?: number
          source_id?: string | null
          starts_at_local?: string | null
          timezone?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          day_id?: string
          day_offset?: number
          ends_at_local?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["event_kind"] | null
          location?: string | null
          notes?: string | null
          organization_id?: string
          sort_order?: number
          source_id?: string | null
          starts_at_local?: string | null
          timezone?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_day_id_fkey"
            columns: ["day_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "day"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "event_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      model_call: {
        Row: {
          cache_read_tokens: number | null
          cache_write_tokens: number | null
          changeset_id: string | null
          created_at: string
          id: string
          input_tokens: number | null
          latency_ms: number | null
          model: string
          organization_id: string
          output_tokens: number | null
          person_id: string | null
          purpose: Database["public"]["Enums"]["model_call_purpose"]
          reasoning_tokens: number | null
          source_id: string | null
          status: Database["public"]["Enums"]["model_call_status"]
          total_tokens: number | null
          tour_id: string | null
        }
        Insert: {
          cache_read_tokens?: number | null
          cache_write_tokens?: number | null
          changeset_id?: string | null
          created_at?: string
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model: string
          organization_id: string
          output_tokens?: number | null
          person_id?: string | null
          purpose: Database["public"]["Enums"]["model_call_purpose"]
          reasoning_tokens?: number | null
          source_id?: string | null
          status: Database["public"]["Enums"]["model_call_status"]
          total_tokens?: number | null
          tour_id?: string | null
        }
        Update: {
          cache_read_tokens?: number | null
          cache_write_tokens?: number | null
          changeset_id?: string | null
          created_at?: string
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model?: string
          organization_id?: string
          output_tokens?: number | null
          person_id?: string | null
          purpose?: Database["public"]["Enums"]["model_call_purpose"]
          reasoning_tokens?: number | null
          source_id?: string | null
          status?: Database["public"]["Enums"]["model_call_status"]
          total_tokens?: number | null
          tour_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "model_call_changeset_id_fkey"
            columns: ["changeset_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "changeset"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "model_call_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "model_call_person_id_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "model_call_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "model_call_tour_id_fkey"
            columns: ["tour_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "tour"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      organization: {
        Row: {
          created_at: string
          id: string
          name: string
          sandbox_expires_at: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          sandbox_expires_at?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          sandbox_expires_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      person: {
        Row: {
          auth_user_id: string | null
          created_at: string
          email: string | null
          full_name: string
          id: string
          notes: string | null
          organization_id: string
          phone: string | null
          source_id: string | null
          updated_at: string
        }
        Insert: {
          auth_user_id?: string | null
          created_at?: string
          email?: string | null
          full_name: string
          id?: string
          notes?: string | null
          organization_id: string
          phone?: string | null
          source_id?: string | null
          updated_at?: string
        }
        Update: {
          auth_user_id?: string | null
          created_at?: string
          email?: string | null
          full_name?: string
          id?: string
          notes?: string | null
          organization_id?: string
          phone?: string | null
          source_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "person_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "person_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      person_invite: {
        Row: {
          claimed_at: string | null
          claimed_by: string | null
          created_at: string
          created_by: string | null
          email: string
          expires_at: string
          id: string
          organization_id: string
          person_id: string
          revoked_at: string | null
          token_hash: string
        }
        Insert: {
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
          created_by?: string | null
          email: string
          expires_at: string
          id?: string
          organization_id: string
          person_id: string
          revoked_at?: string | null
          token_hash: string
        }
        Update: {
          claimed_at?: string | null
          claimed_by?: string | null
          created_at?: string
          created_by?: string | null
          email?: string
          expires_at?: string
          id?: string
          organization_id?: string
          person_id?: string
          revoked_at?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "person_invite_created_by_fkey"
            columns: ["created_by", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "person_invite_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "person_invite_person_id_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      share_link: {
        Row: {
          created_at: string
          created_by: string | null
          day_id: string
          expires_at: string
          id: string
          label: string | null
          organization_id: string
          revoked_at: string | null
          token_hash: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          day_id: string
          expires_at: string
          id?: string
          label?: string | null
          organization_id: string
          revoked_at?: string | null
          token_hash: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          day_id?: string
          expires_at?: string
          id?: string
          label?: string | null
          organization_id?: string
          revoked_at?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "share_link_created_by_fkey"
            columns: ["created_by", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "share_link_day_id_fkey"
            columns: ["day_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "day"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "share_link_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
        ]
      }
      source: {
        Row: {
          content: string | null
          created_at: string
          created_by: string | null
          id: string
          kind: Database["public"]["Enums"]["source_kind"]
          label: string | null
          mime_type: string | null
          organization_id: string
          storage_path: string | null
          tour_id: string
        }
        Insert: {
          content?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          kind: Database["public"]["Enums"]["source_kind"]
          label?: string | null
          mime_type?: string | null
          organization_id: string
          storage_path?: string | null
          tour_id: string
        }
        Update: {
          content?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["source_kind"]
          label?: string | null
          mime_type?: string | null
          organization_id?: string
          storage_path?: string | null
          tour_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_created_by_fkey"
            columns: ["created_by", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "source_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "source_tour_id_fkey"
            columns: ["tour_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "tour"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      thread_message: {
        Row: {
          about_message_id: string | null
          answer: string | null
          answered_as: string | null
          cites: Json | null
          content: string | null
          correction_id: string | null
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["thread_message_kind"]
          organization_id: string
          person_id: string
          source_id: string | null
          tour_id: string
          typed_answers: number
        }
        Insert: {
          about_message_id?: string | null
          answer?: string | null
          answered_as?: string | null
          cites?: Json | null
          content?: string | null
          correction_id?: string | null
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["thread_message_kind"]
          organization_id: string
          person_id: string
          source_id?: string | null
          tour_id: string
          typed_answers?: number
        }
        Update: {
          about_message_id?: string | null
          answer?: string | null
          answered_as?: string | null
          cites?: Json | null
          content?: string | null
          correction_id?: string | null
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["thread_message_kind"]
          organization_id?: string
          person_id?: string
          source_id?: string | null
          tour_id?: string
          typed_answers?: number
        }
        Relationships: [
          {
            foreignKeyName: "thread_message_about_message_id_fkey"
            columns: ["about_message_id", "person_id", "tour_id"]
            isOneToOne: false
            referencedRelation: "thread_message"
            referencedColumns: ["id", "person_id", "tour_id"]
          },
          {
            foreignKeyName: "thread_message_correction_id_fkey"
            columns: ["correction_id", "tour_id"]
            isOneToOne: false
            referencedRelation: "correction"
            referencedColumns: ["id", "tour_id"]
          },
          {
            foreignKeyName: "thread_message_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thread_message_person_id_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "thread_message_source_id_fkey"
            columns: ["source_id", "tour_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "tour_id"]
          },
          {
            foreignKeyName: "thread_message_tour_id_fkey"
            columns: ["tour_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "tour"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      tour: {
        Row: {
          act_id: string
          archived_at: string | null
          created_at: string
          ends_on: string | null
          id: string
          name: string
          notes: string | null
          organization_id: string
          starts_on: string | null
          updated_at: string
        }
        Insert: {
          act_id: string
          archived_at?: string | null
          created_at?: string
          ends_on?: string | null
          id?: string
          name: string
          notes?: string | null
          organization_id: string
          starts_on?: string | null
          updated_at?: string
        }
        Update: {
          act_id?: string
          archived_at?: string | null
          created_at?: string
          ends_on?: string | null
          id?: string
          name?: string
          notes?: string | null
          organization_id?: string
          starts_on?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tour_act_id_fkey"
            columns: ["act_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "act"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "tour_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
        ]
      }
      tour_person: {
        Row: {
          access: Database["public"]["Enums"]["tour_access"]
          created_at: string
          id: string
          organization_id: string
          person_id: string
          role: string | null
          tour_id: string
          updated_at: string
        }
        Insert: {
          access?: Database["public"]["Enums"]["tour_access"]
          created_at?: string
          id?: string
          organization_id: string
          person_id: string
          role?: string | null
          tour_id: string
          updated_at?: string
        }
        Update: {
          access?: Database["public"]["Enums"]["tour_access"]
          created_at?: string
          id?: string
          organization_id?: string
          person_id?: string
          role?: string | null
          tour_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tour_person_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tour_person_person_id_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "tour_person_tour_id_fkey"
            columns: ["tour_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "tour"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      travel: {
        Row: {
          arrive_at_local: string | null
          arrive_day_offset: number
          arrive_timezone: string | null
          carrier: string | null
          created_at: string
          day_id: string
          depart_at_local: string | null
          depart_timezone: string | null
          destination: string | null
          id: string
          mode: Database["public"]["Enums"]["travel_mode"]
          notes: string | null
          organization_id: string
          origin: string | null
          reference: string | null
          source_id: string | null
          updated_at: string
          visibility: Database["public"]["Enums"]["visibility"]
        }
        Insert: {
          arrive_at_local?: string | null
          arrive_day_offset?: number
          arrive_timezone?: string | null
          carrier?: string | null
          created_at?: string
          day_id: string
          depart_at_local?: string | null
          depart_timezone?: string | null
          destination?: string | null
          id?: string
          mode?: Database["public"]["Enums"]["travel_mode"]
          notes?: string | null
          organization_id: string
          origin?: string | null
          reference?: string | null
          source_id?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["visibility"]
        }
        Update: {
          arrive_at_local?: string | null
          arrive_day_offset?: number
          arrive_timezone?: string | null
          carrier?: string | null
          created_at?: string
          day_id?: string
          depart_at_local?: string | null
          depart_timezone?: string | null
          destination?: string | null
          id?: string
          mode?: Database["public"]["Enums"]["travel_mode"]
          notes?: string | null
          organization_id?: string
          origin?: string | null
          reference?: string | null
          source_id?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "travel_day_id_fkey"
            columns: ["day_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "day"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "travel_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "travel_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      travel_person: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          organization_id: string
          person_id: string
          seat: string | null
          source_id: string | null
          travel_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          organization_id: string
          person_id: string
          seat?: string | null
          source_id?: string | null
          travel_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          organization_id?: string
          person_id?: string
          seat?: string | null
          source_id?: string | null
          travel_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "travel_person_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "travel_person_person_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "travel_person_source_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "travel_person_travel_fkey"
            columns: ["travel_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "travel"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      venue: {
        Row: {
          address: string | null
          capacity: number | null
          city: string | null
          country: string | null
          created_at: string
          id: string
          name: string
          notes: string | null
          organization_id: string
          source_id: string | null
          timezone: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          capacity?: number | null
          city?: string | null
          country?: string | null
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          organization_id: string
          source_id?: string | null
          timezone?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          capacity?: number | null
          city?: string | null
          country?: string | null
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          organization_id?: string
          source_id?: string | null
          timezone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "venue_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "venue_source_id_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
      venue_person: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          organization_id: string
          person_id: string
          role: string | null
          source_id: string | null
          updated_at: string
          venue_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          organization_id: string
          person_id: string
          role?: string | null
          source_id?: string | null
          updated_at?: string
          venue_id: string
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          organization_id?: string
          person_id?: string
          role?: string | null
          source_id?: string | null
          updated_at?: string
          venue_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "venue_person_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organization"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "venue_person_person_fkey"
            columns: ["person_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "person"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "venue_person_source_fkey"
            columns: ["source_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "source"
            referencedColumns: ["id", "organization_id"]
          },
          {
            foreignKeyName: "venue_person_venue_fkey"
            columns: ["venue_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "venue"
            referencedColumns: ["id", "organization_id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      apply_changeset: {
        Args: { p_changeset_id: string }
        Returns: {
          applied_item_id: string
          applied_operation: Database["public"]["Enums"]["changeset_operation"]
          applied_row_id: string
          applied_sort: number
          applied_target: Database["public"]["Enums"]["changeset_target"]
        }[]
      }
      approve_and_apply_changeset: {
        Args: { p_changeset_id: string; p_item_ids: string[] }
        Returns: number
      }
      before_user_created: { Args: { event: Json }; Returns: Json }
      begin_model_call: {
        Args: {
          p_model: string
          p_purpose: Database["public"]["Enums"]["model_call_purpose"]
          p_source_id?: string
          p_tour_id: string
        }
        Returns: string
      }
      can_admin_day: { Args: { p_day_id: string }; Returns: boolean }
      can_admin_tour: { Args: { p_tour_id: string }; Returns: boolean }
      claim_person_invite: { Args: { p_token: string }; Returns: string }
      create_changeset: {
        Args: { p_items: Json; p_refused?: Json; p_source_id: string }
        Returns: string
      }
      create_person_invite: {
        Args: { p_email?: string; p_expires_in?: string; p_person_id: string }
        Returns: {
          invite_expires_at: string
          invite_id: string
          invite_token: string
        }[]
      }
      create_sandbox: { Args: never; Returns: string }
      create_share_link: {
        Args: { p_day_id: string; p_expires_in?: string; p_label?: string }
        Returns: {
          share_expires_at: string
          share_link_id: string
          share_token: string
        }[]
      }
      delete_expired_sandbox: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      expired_sandboxes: {
        Args: never
        Returns: {
          object_names: string[]
          organization_id: string
        }[]
      }
      finish_model_call: {
        Args: {
          p_cache_read_tokens?: number
          p_cache_write_tokens?: number
          p_call: string
          p_changeset_id?: string
          p_input_tokens?: number
          p_latency_ms: number
          p_output_tokens?: number
          p_reasoning_tokens?: number
          p_status: Database["public"]["Enums"]["model_call_status"]
          p_total_tokens?: number
        }
        Returns: undefined
      }
      mark_day_viewed: {
        Args: { p_day_id: string; p_viewed_at?: string }
        Returns: boolean
      }
      revise_changeset: {
        Args: {
          p_changeset_id: string
          p_correction_id: string
          p_items: Json
          p_refused?: Json
        }
        Returns: string
      }
      share_link_expires_at: { Args: never; Returns: string }
      undo_revision: { Args: { p_changeset_id: string }; Returns: string }
    }
    Enums: {
      changeset_item_status: "proposed" | "approved" | "rejected"
      changeset_operation: "create" | "update"
      changeset_status:
        | "proposed"
        | "applied"
        | "discarded"
        | "superseded"
        | "undone"
      changeset_target:
        | "day"
        | "event"
        | "venue"
        | "accommodation"
        | "accommodation_booking"
        | "travel"
        | "person"
        | "venue_person"
        | "travel_person"
        | "accommodation_booking_person"
      day_type: "show" | "travel" | "off" | "press" | "rehearsal"
      event_kind: "set" | "van_call"
      model_call_purpose: "extraction" | "correction" | "question" | "sort"
      model_call_status:
        | "ok"
        | "repaired"
        | "schema_violation"
        | "truncated"
        | "error"
        | "started"
      source_kind: "text" | "image" | "pdf"
      thread_message_kind:
        | "source"
        | "correction"
        | "clarification"
        | "question"
      tour_access: "admin" | "member"
      travel_mode: "flight" | "drive" | "bus" | "train" | "ferry" | "other"
      visibility: "tour" | "staff"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      changeset_item_status: ["proposed", "approved", "rejected"],
      changeset_operation: ["create", "update"],
      changeset_status: [
        "proposed",
        "applied",
        "discarded",
        "superseded",
        "undone",
      ],
      changeset_target: [
        "day",
        "event",
        "venue",
        "accommodation",
        "accommodation_booking",
        "travel",
        "person",
        "venue_person",
        "travel_person",
        "accommodation_booking_person",
      ],
      day_type: ["show", "travel", "off", "press", "rehearsal"],
      event_kind: ["set", "van_call"],
      model_call_purpose: ["extraction", "correction", "question", "sort"],
      model_call_status: [
        "ok",
        "repaired",
        "schema_violation",
        "truncated",
        "error",
        "started",
      ],
      source_kind: ["text", "image", "pdf"],
      thread_message_kind: [
        "source",
        "correction",
        "clarification",
        "question",
      ],
      tour_access: ["admin", "member"],
      travel_mode: ["flight", "drive", "bus", "train", "ferry", "other"],
      visibility: ["tour", "staff"],
    },
  },
} as const

