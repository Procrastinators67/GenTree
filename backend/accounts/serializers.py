"""Serializers for the password reset flow.

The serializers here are deliberately thin. The reset flow has two rules
that matter:

* an unknown email address must not be told apart from a known one, so the
  request serializer only checks that an email address was given; and
* the new password goes through the same validators as the signup path.
"""
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers


class ForgotPasswordSerializer(serializers.Serializer):
    """The request for a password reset link.

    Only the shape of the email address is checked. Whether an account
    exists for it is not answered here, because that answer would tell a
    caller which email addresses are registered.
    """

    email = serializers.EmailField()


class ResetPasswordSerializer(serializers.Serializer):
    """A new password, set with a reset token.

    The password goes through the same validators as the signup path, so a
    password that could not have been chosen at signup cannot be chosen
    here either.
    """

    new_password = serializers.CharField()

    def validate_new_password(self, value):
        validate_password(value)
        return value
