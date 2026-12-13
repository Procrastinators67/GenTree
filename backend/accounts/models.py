from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Individual account. One user may own or be invited to many trees."""

    email = models.EmailField(unique=True)
    locale = models.CharField(
        max_length=16, default="en", help_text="Language code for kinship titles."
    )
    created_at = models.DateTimeField(auto_now_add=True)

    REQUIRED_FIELDS = ["email"]

    def __str__(self) -> str:
        return self.username
